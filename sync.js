var TextFoldZoteroSync = new class {
  constructor() {
    this.core = TextFoldSyncCore;
    this.l10n = TextFoldL10n;
    this.imports = new TextFoldImports(this);
    this.running = false; this.stopped = true; this.timer = null;
    this.files = new Map(); this.hashes = new Map(); this.docs = new Map();
    this.report = {status:'initializing'};
  }
  async start() {
    this.dir = PathUtils.join(PathUtils.profileDir, 'textfold-zotero-sync');
    await IOUtils.makeDirectory(this.dir,{ignoreExisting:true});
    this.state = await this.read(PathUtils.join(this.dir,'state.json'), {format:1,entries:{}});
    if(this.state.format!==1||!this.state.entries)throw new Error(this.l10n.text('stateFormat'));
    this.state.issues ||= {};
    this.config = await this.read(PathUtils.join(this.dir,'config.json'), {enabled:false,interval:5000});
    this.setLibraryRoot(this.config.libraryRoot || this.defaultLibraryRoot());
    this.stopped=false; this.report={status:this.config.enabled?'ready':'paused',time:new Date().toISOString()};
    await this.write('status.json',this.report); this.schedule();
  }
  defaultLibraryRoot() {
    const customRoot = Services.env.get('TEXTFOLD_DATA')?.trim();
    if (customRoot) return customRoot;
    if (platform === 'Darwin') return PathUtils.join(homeDir, 'Library', 'Application Support', 'TextFold');
    if (platform === 'WINNT') {
      const localAppData = Services.env.get('LOCALAPPDATA');
      if (localAppData) return PathUtils.join(localAppData, 'TextFold');
    }
    return null;
  }
  setLibraryRoot(root) {
    this.libraryRoot = root;
    this.papers = root ? PathUtils.join(root, 'papers') : null;
    this.files.clear();
    this.hashes.clear();
    this.docs.clear();
  }
  async chooseLibrary(window) {
    const picker = new FilePicker();
    picker.init(window, this.l10n.text('pickFolder'), picker.modeGetFolder);
    if (this.libraryRoot) picker.displayDirectory = this.libraryRoot;
    if (await picker.show() !== picker.returnOK) return;
    const root = picker.file;
    const papers = PathUtils.join(root, 'papers');
    if (!await IOUtils.exists(papers) || (await IOUtils.stat(papers)).type !== 'directory') {
      throw new Error(this.l10n.text('invalidFolder'));
    }
    await this.saveLibraryRoot(root);
    return root;
  }
  async saveLibraryRoot(root) {
    if (this.running || this.changingLibrary) throw new Error(this.l10n.text('waitTransfer'));
    this.changingLibrary = true;
    try {
      const config = {...this.config, libraryRoot: root};
      await this.write('config.json', config);
      this.config = config;
      this.setLibraryRoot(root || this.defaultLibraryRoot());
      this.report = {status: 'ready'};
    } finally {
      this.changingLibrary = false;
    }
  }
  async stop() {
    this.stopped=true; if(this.timer)clearTimeout(this.timer);
    while(this.running || this.changingLibrary)await new Promise(resolve=>setTimeout(resolve,50));
  }
  schedule() {
    if(this.stopped)return;
    this.timer=setTimeout(async()=>{try{if(this.config.enabled)await this.sync();}catch(e){Zotero.logError(e);}finally{this.schedule();}},this.config.interval||5000);
  }
  async read(path,fallback) {
    try{return JSON.parse(await IOUtils.readUTF8(path));}catch(e){if(fallback!==undefined&&e.name==='NotFoundError')return fallback;throw e;}
  }
  async write(name,value) {
    const path=PathUtils.join(this.dir,name);
    const payload = JSON.stringify(value,null,2)+'\n';
    for (let attempt = 0; ; attempt++) {
      try {
        await IOUtils.writeUTF8(path,payload,{tmpPath:path+'.tmp',flush:true});
        return;
      } catch (error) {
        // On Windows a short-lived file handle can prevent the atomic replace.
        if (platform !== 'WINNT' || error.name !== 'NotAllowedError' || attempt >= 3) throw error;
        await new Promise(resolve => setTimeout(resolve, 50 * (attempt + 1)));
      }
    }
  }
  async persist(){await this.write('state.json',this.state);}
  hash(text){return Zotero.Utilities.Internal.md5(String(text));}
  itemState(item) {
    if(item.isAnnotation())return this.core.stable({parent:item.parentKey,type:item.annotationType,text:item.annotationText||'',comment:item.annotationComment||'',position:JSON.parse(item.annotationPosition),color:item.annotationColor,pageLabel:item.annotationPageLabel,sortIndex:item.annotationSortIndex,tags:item.getTags(),relations:item.getRelations()});
    return this.core.stable({parent:item.parentKey,html:item.getNote(),tags:item.getTags(),relations:item.getRelations()});
  }
  key(uri) {
    const hex=this.hash(uri),chars='23456789ABCDEFGHIJKLMNPQRSTUVWXYZ';
    return Array.from({length:8},(_,i)=>chars[parseInt(hex.slice(i*2,i*2+2),16)%chars.length]).join('');
  }
  async fileHash(path) {
    const stat=await IOUtils.stat(path),token=stat.lastModified+':'+stat.size;
    const cached=this.hashes.get(path); if(cached?.token===token)return cached.hash;
    const hash=await Zotero.Utilities.Internal.md5Async(path);this.hashes.set(path,{token,hash});return hash;
  }
  library(z) {
    if(z.library==='users/0'||z.library==='users/'+Zotero.Users.getCurrentUserID())return Zotero.Libraries.userLibraryID;
    const group=/^groups\/(\d+)$/.exec(z.library||'');return group?Zotero.Groups.getLibraryIDFromGroupID(Number(group[1])):null;
  }
  async linksByPaper() {
    const records = await this.read(PathUtils.join(this.libraryRoot, 'zotero.json'), {});
    const links = new Map();
    for (const [key, record] of Object.entries(records)) {
      const match = /^((?:users|groups)\/\d+)\/([A-Z0-9]{8})$/.exec(key);
      if (!match || !record?.paper) continue;
      const references = links.get(record.paper) || [];
      references.push({library: match[1], item: match[2]});
      links.set(record.paper, references);
    }
    return links;
  }
  async attachment(parent,paperDir) {
    const source=PathUtils.join(paperDir,'source.pdf');
    if(!await IOUtils.exists(source))return {reason:this.l10n.text('noLocalPdf')};
    const hash=await this.fileHash(source),matches=[];
    for(const item of await Zotero.Items.getAsync(parent.getAttachments())) {
      if(!item.isPDFAttachment()||item.deleted)continue;
      const path=await item.getFilePathAsync();
      if(path&&await IOUtils.exists(path)&&await this.fileHash(path)===hash)matches.push(item);
    }
    return matches.length===1?{item:matches[0],hash}:{reason:matches.length?this.l10n.text('multiplePdfs'):this.l10n.text('unmatchedPdf')};
  }
  async document(id, lang = 'en') {
    const key = id + ':' + lang;
    if(this.docs.has(key))return this.docs.get(key);
    try {
      const file=PathUtils.join(this.libraryRoot,'server.json');const server=await this.read(file);
      const u=new URL(server.url);if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||u.username||u.password)throw new Error(this.l10n.text('localAddress'));
      const response=await Zotero.HTTP.request('GET',u.origin+'/api/doc/'+encodeURIComponent(id)+'?lang='+encodeURIComponent(lang),{timeout:3000});
      const doc=JSON.parse(response.responseText);this.docs.set(key,doc);return doc;
    }catch{return null;}
  }
  async quotations(id,note,previousText) {
    if(note.anchor?.on==='paper'||note.anchor?.lost)return [];
    const exact = note.anchor?.quote;
    let sentence = '';
    if(note.anchor?.unit) {
      const d=await this.document(id); const unit=d?.sections?.flatMap(s=>s.units||[]).find(u=>u.id===note.anchor.unit);
      if(unit) {
        const sents=note.anchor.sents;
        if(sents?.length&&Array.isArray(unit.sentences)){
          sentence=sents.map(i=>unit.sentences[i]).filter(Boolean).join(' ');
        }
        if (!exact?.exact && !sentence) sentence = unit.full || '';
      }
    }
    if (exact?.exact) {
      const quotes = [{text:exact.exact, prefix:exact.prefix, suffix:exact.suffix, sentence:sentence || previousText}];
      // Sentence alignment across languages is reliable only for whole sentences.
      const {lang, sents} = note.anchor;
      if (sentence && lang && lang !== 'en' && sents?.length) {
        const translated = await this.document(id, lang);
        const unit = translated?.sections?.flatMap(s => s.units || []).find(u => u.id === note.anchor.unit);
        const sentences = sents.map(i => unit?.sentences?.[i]);
        if (sentences.every(Boolean) && this.core.normalized(sentences.join(' ')) === this.core.normalized(exact.exact)) {
          quotes.push({text:sentence});
        }
      }
      return quotes;
    }
    return this.core.normalized(sentence).length >= 18 ? [{text:sentence}] : [];
  }
  unwrap(x){return x?.wrappedJSObject||x;}
  async locate(attachment,quotations) {
    if(!quotations.length)return null;
    let reader=(Zotero.Reader._readers||[]).find(r=>Number(r?.itemID||r?._item?.id)===attachment.id),opened=!reader;
    try {
      if(!reader)reader=await Zotero.Reader.open(attachment.id,undefined,{openInBackground:true});
      await reader._initPromise;
      const internal=this.unwrap(reader._internalReader),view=this.unwrap(internal._primaryView);
      await view.initializedPromise;
      const app=this.unwrap(this.unwrap(view._iframeWindow).PDFViewerApplication),pdf=this.unwrap(app.pdfDocument);
      if(!pdf||pdf.numPages>500||typeof view._getAnnotationFromSelectionRanges!=='function')return null;
      const pages=[],deadline=Date.now()+30000;
      for(let i=0;i<pdf.numPages;i++) {
        if(this.stopped||Date.now()>deadline)return null;
        if(view._ensureBasicPageData)await view._ensureBasicPageData(i);else await view._documentData.ensurePage(i);
        const chars=this.unwrap(view._pdfPages[i])?.chars;if(!Array.isArray(chars))return null;
        pages.push({chars,index:this.core.pageIndex(chars)});
      }
      for(const quote of quotations) {
        const m=this.core.selectedSpan(pages,quote);
        if(!m)continue;
        const range=this.core.selection(pages[m.page].chars,m.start,m.end,m.page);
        const json=this.unwrap(reader._iframeWindow)?.JSON||this.unwrap(view._iframeWindow)?.JSON;
        const native=value=>json?json.parse(JSON.stringify(value)):value;
        const box=view._pdfPages[m.page].viewBox;
        const top=Math.max(0,Math.floor(box[3]-box[1]-Math.max(...range.position.rects.map(r=>r[3]))));
        const meta=view.getAnnotationMeta?view.getAnnotationMeta(native(range.position)):{sortIndex:[String(m.page).padStart(5,'0'),String(m.start).padStart(6,'0'),String(top).padStart(5,'0')].join('|')};
        const annotation=view._getAnnotationFromSelectionRanges(native([{...range,sortIndex:meta.sortIndex}]),'highlight');
        if(annotation?.position?.rects?.length&&annotation.text&&annotation.sortIndex)return JSON.parse(JSON.stringify(annotation));
      }
      return null;
    }finally {if(opened&&reader&&Zotero.getMainWindow().Zotero_Tabs?.selectedID!==reader.tabID)await reader.close();}
  }
  owns(item,uri){
    const entry=this.state.entries[uri];
    return !!entry&&entry.key===item.key&&entry.libraryID===item.libraryID&&entry.kind===(item.isAnnotation()?'annotation':'note');
  }
  async transfer(paper,meta,note,parent,att,options={}) {
    const uri=this.core.uri(paper,note.id),entry=this.state.entries[uri];
    const coding=this.core.noteCoding(note,this.config.codeColors);
    coding.color ||= this.config.defaultColor || this.core.colors.purple;
    const source=this.hash(this.core.sourceSignature(note, entry?.kind==='annotation', coding));
    const addedTags=new Set(entry?.addedTags||[]);
    if(entry&&(entry.libraryID!==parent.libraryID||entry.parent!==parent.key))return {result:'conflict',reason:this.l10n.text('sourceChanged'),uri};
    const key=entry?.key||this.key(uri+'|'+parent.libraryKey);
    let item=Zotero.Items.getByLibraryAndKey(parent.libraryID,key)||null;
    if(item&&!this.owns(item,uri))return {result:'conflict',reason:this.l10n.text('foreignKey'),uri};
    if(item?.deleted||entry&&!item)return {result:'deleted',reason:this.l10n.text('deleted'),uri};
    if(entry?.blocked)return {result:'conflict',reason:this.l10n.text('edited'),uri};
    if(item?.isAnnotation()&&(!att.item||att.item.key!==item.parentKey))return {result:'conflict',reason:this.l10n.text('pdfChanged'),uri};
    const current=item?this.hash(this.itemState(item)):null;
    const anchor=this.hash(this.core.stable(note.anchor||{}));
    const refine = item?.isAnnotation() && entry.anchor === anchor && !entry.preciseRange &&
      note.anchor?.quote?.exact && this.core.normalized(item.annotationText) !== this.core.normalized(note.anchor.quote.exact);
    const decision=this.core.decision(entry,item,current,source);
    if(decision==='conflict'||decision==='deleted')return {result:decision,uri};
    if(decision==='unchanged' && !(refine && options.manual))return {result:decision,uri};
    if(item&&!entry)return {result:'conflict',reason:this.l10n.text('noSnapshot'),uri};
    if(options.dryRun)return {result:decision,uri,target:entry?.kind||'auto'};
    const old=item?item.toJSON():null;
    let geometry=null,reason=att.reason||'';
    if(!item||item.isAnnotation()&&(entry?.anchor!==anchor || refine)) {
      const quotes=await this.quotations(paper,note,refine ? item.annotationText : '');
      if(att.item&&quotes.length)try{geometry=await this.locate(att.item,quotes);}catch(e){reason=this.l10n.text('positionError', e.message);}
      if (decision === 'unchanged' && !geometry) return {result:'unchanged',uri};
      if(item?.isAnnotation()&&!geometry&&!refine)return {result:'conflict',reason:this.l10n.text('newPassageMissing'),uri};
      if(!item&&!geometry&&!reason)reason=note.anchor?.on==='paper'?this.l10n.text('wholeDocument'):this.l10n.text('noPassage');
    }
    if(item){options.journal?.snapshot(item);await this.write('last-before-change.json',{time:new Date().toISOString(),uri,item:old});}
    if(item&&this.hash(this.itemState(item))!==current)return {result:'conflict',reason:this.l10n.text('editedDuringTransfer'),uri};
    if(item?.isAnnotation()||geometry) {
      const json=item?Zotero.Annotations.toJSONSync(item):{...geometry,key,type:'highlight'};
      if(item&&geometry)for(const field of ['text','position','pageLabel','sortIndex'])json[field]=geometry[field];
      json.key=key;
      json.comment=this.core.annotationComment(note);
      json.color=coding.color;
      json.tags=(json.tags||[]).filter(tag=>tag.name!=='TextFold' && (!addedTags.has(tag.name) || coding.tags.includes(tag.name)));
      for (const name of coding.tags) {
        if (!json.tags.some(tag=>tag.name===name)) {json.tags.push({name});addedTags.add(name);}
      }
      item=await Zotero.Annotations.saveFromJSON(item?.parentItem||att.item,json);
    }else {
      if(!item){item=new Zotero.Item('note');item.libraryID=parent.libraryID;item.key=key;await item.loadPrimaryData();item.parentID=parent.id;item.addTag('TextFold');}
      for (const tag of addedTags) if (!coding.tags.includes(tag)) item.removeTag(tag);
      for (const tag of coding.tags) {
        if (!item.getTags().some(existing=>existing.tag===tag)) {item.addTag(tag);addedTags.add(tag);}
      }
      item.setNote(this.core.noteHTML(paper,note,this.l10n.savedReason(entry?.reason||reason)));await item.saveTx({skipSelect:true});
    }
    if(!old)options.journal?.recordCreatedItem(item);
    const isAnnotation=item.isAnnotation();
    this.state.entries[uri]={key:item.key,libraryID:item.libraryID,parent:parent.key,attachment:isAnnotation?item.parentItem.key:null,kind:isAnnotation?'annotation':'note',source:entry?source:this.hash(this.core.sourceSignature(note,isAnnotation,coding)),addedTags:[...addedTags].filter(tag=>coding.tags.includes(tag)),preciseRange:isAnnotation && (!refine || !!geometry),anchor,target:this.hash(this.itemState(item)),reason:entry?.reason||reason,time:new Date().toISOString()};
    await this.persist();
    return {result:old?'updated':'created',uri,key:item.key,id:item.id,kind:this.state.entries[uri].kind,pageIndex:item.isAnnotation()?JSON.parse(item.annotationPosition).pageIndex:null,reason};
  }
  async sync(options={}) {
    if (this.running || this.changingLibrary) return {status:'busy'};
    this.running=true;const report={time:new Date().toISOString(),dryRun:!!options.dryRun,results:[],errors:[],status:'ok'};
    try {
      if (!this.papers || !await IOUtils.exists(this.papers)) {
        report.status = 'waiting-for-textfold';
        this.report = report;
        if (!options.dryRun) await this.write('status.json', report);
        return report;
      }
      let links = new Map();
      try {
        links = await this.linksByPaper();
      } catch (error) {
        report.errors.push({paper:'zotero.json', error:String(error.message || error)});
      }
      for(const dir of await IOUtils.getChildren(this.papers)) {
        if(this.stopped)break;
        const stat=await IOUtils.stat(dir);if(stat.type!=='directory')continue;
        const paper=PathUtils.filename(dir);if(!/^[\w.-]{1,120}$/.test(paper))continue;
        const notesPath=PathUtils.join(dir,'notes.json');if(!await IOUtils.exists(notesPath))continue;
        try {
          const meta = await this.read(PathUtils.join(dir, 'meta.json'));
          const references = links.get(paper) || [];
          if (!meta.zotero && references.length > 1) throw new Error(this.l10n.text('ambiguousSource'));
          const imported = this.imports.record(paper);
          const reference = meta.zotero || references[0] || (imported?.ready && imported);
          if (!reference) continue;
          const ns = await IOUtils.stat(notesPath);
          const signature = [ns.lastModified, ns.size, reference.library || reference.libraryID, reference.item].join(':');
          if(!options.manual&&!options.dryRun&&this.files.get(paper)===signature)continue;
          const data=await this.read(notesPath);
          if(!['textfold/notes','paperfold/notes','dynamic-reader/notes'].includes(data.format)||data.version!==1||data.paper.id!==paper||!Array.isArray(data.notes))throw new Error(this.l10n.text('invalidNotes'));
          if(!data.notes.length){
            const prefix='textfold://open?paper='+encodeURIComponent(paper)+'&n=';
            if(!options.dryRun){this.files.set(paper,signature);for(const uri of Object.keys(this.state.issues))if(uri.startsWith(prefix))delete this.state.issues[uri];}
            continue;
          }
          const libraryID=reference === imported ? imported.libraryID : this.library(reference);
          if(!libraryID)throw new Error(this.l10n.text('unmappedLibrary'));
          const parent=Zotero.Items.getByLibraryAndKey(libraryID,reference.item);
          if(!parent||!parent.isRegularItem())throw new Error(this.l10n.text('missingSource'));
          if(parent.deleted)throw new Error(this.l10n.text('trashedSource'));
          if(!Zotero.Libraries.get(libraryID).editable)throw new Error(this.l10n.text('readOnly'));
          const ids=data.notes.map(n=>n.id);if(new Set(ids).size!==ids.length)throw new Error(this.l10n.text('duplicateId'));
          const prefix='textfold://open?paper='+encodeURIComponent(paper)+'&n=';
          for(const uri of Object.keys(this.state.issues))if(uri.startsWith(prefix)&&!ids.includes(decodeURIComponent(uri.slice(prefix.length))))delete this.state.issues[uri];
          let att=null;
          for(const note of data.notes) {
            if(!/^[\w-]{1,80}$/.test(note.id))throw new Error(this.l10n.text('invalidId'));
            if((note.thread||[]).some(t=>t.pending))continue;
            if(!att)att=await this.attachment(parent,dir);
            const result=await this.transfer(paper,meta,note,parent,att,options);
            report.results.push(result);
            if(!options.dryRun){
              if(['conflict','deleted'].includes(result.result)){
                const old=this.state.issues[result.uri];
                this.state.issues[result.uri]={type:result.result,title:meta.title||paper,reason:result.reason||this.l10n.text('noteChanged'),time:old?.time||new Date().toISOString()};
                if(!old&&result.result==='conflict')this.notifyConflict();
              }else delete this.state.issues[result.uri];
            }
          }
          if(!options.dryRun)this.files.set(paper,signature);
        }catch(e){report.errors.push({paper,error:String(e.message||e)});}
      }
      report.issues=Object.values(this.state.issues);
      if(report.errors.length||report.issues.some(i=>i.type==='conflict'))report.status='attention';
      this.report=report;if(!options.dryRun){await this.persist();await this.write('status.json',report);}
      return report;
    }finally{this.running=false;}
  }
  async saveCodeColors(rows, defaultColor = this.config.defaultColor || this.core.colors.purple) {
    const codeColors = this.core.validateCodeColors(rows);
    if (!Object.values(this.core.colors).includes(defaultColor)) throw new Error(this.l10n.text('invalidColor'));
    if (this.running || this.changingLibrary) throw new Error(this.l10n.text('waitTransfer'));
    this.changingLibrary = true;
    try {
      const codeColorGroups = rows.map(([keywords]) => this.core.ruleKeywords(keywords));
      const config = {...this.config, codeColors, codeColorGroups, defaultColor};
      await this.write('config.json', config);
      this.config = config;
      this.files.clear();
    } finally {
      this.changingLibrary = false;
    }
    return this.sync({manual:true});
  }
  async enabled(value) {
    if (this.changingLibrary) throw new Error(this.l10n.text('waitFolder'));
    this.changingLibrary = true;
    try {
      const config = {...this.config, enabled: !!value};
      await this.write('config.json', config);
      this.config = config;
      return config.enabled;
    } finally {
      this.changingLibrary = false;
    }
  }
  notifyConflict(){try{const p=new Zotero.ProgressWindow({closeOnClick:true});p.changeHeadline('TextFold → Zotero');p.addDescription(this.l10n.text('conflictNotice'));p.show();p.startCloseTimer(8000);}catch(e){Zotero.debug('TextFold sync conflict: '+e.message);}}
  openPreferences() {
    return Zotero.Utilities.Internal.openPreferences('textfold-zotero-settings');
  }
  addMenu(window) {
    const doc=window.document,parent=doc.getElementById('menu_ToolsPopup');if(!parent||doc.getElementById('textfold-sync-menu'))return;
    const menu=doc.createXULElement('menu');menu.id='textfold-sync-menu';menu.setAttribute('label','TextFold → Zotero');
    const popup=doc.createXULElement('menupopup');
    for (const [label, callback] of [
      [this.l10n.text('settings'), () => this.openPreferences()],
      [this.l10n.text('transferNow'), async () => {
        const win = await this.openPreferences();
        await this.sync({manual:true});
        win?.document?.getElementById('tfz-preferences')?.dispatchEvent(new win.Event('showing'));
      }],
    ]) {
      const item=doc.createXULElement('menuitem');
      item.setAttribute('label',label);
      item.addEventListener('command',()=>Promise.resolve().then(callback).catch(e=>window.alert(e.message)));
      popup.append(item);
    }
    menu.append(popup);parent.append(menu);
  }
  removeMenu(window){window.document.getElementById('textfold-sync-menu')?.remove();}
};
