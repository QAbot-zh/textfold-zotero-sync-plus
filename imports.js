// Explicit imports only. Ordinary sync never creates a bibliographic item.
var TextFoldImports = class {
  constructor(service) { this.service = service; }

  id(paper) { return JSON.stringify([this.service.libraryRoot, paper]); }
  record(paper) { return this.service.state.imports?.[this.id(paper)]; }
  error(key) { return new Error(this.service.l10n.text(key)); }

  collections() {
    const rows = [];
    for (const lib of Zotero.Libraries.getAll()) {
      if (!lib.editable || !['user','group'].includes(lib.libraryType)) continue;
      const names = [lib.name];
      for (const col of Zotero.Collections.getByLibrary(lib.libraryID, true)) {
        names.length = col.level + 1;
        names.push(col.name);
        rows.push({id:col.id, label:col.name, parentID:col.parentID, libraryID:lib.libraryID,
          libraryName:lib.name, parentPath:names.slice(0,-1).join(' › '), name:names.join(' › ')});
      }
    }
    return rows;
  }

  async candidates() {
    const s = this.service;
    if (!s.papers || !await IOUtils.exists(s.papers)) throw this.error('missingData');
    const links = await s.linksByPaper();
    const rows = [];
    for (const dir of await IOUtils.getChildren(s.papers)) {
      const paper = PathUtils.filename(dir);
      if (!/^[\w-][\w.-]{0,119}$/.test(paper) || (await IOUtils.stat(dir)).type !== 'directory') continue;
      const meta = await s.read(PathUtils.join(dir,'meta.json'), null);
      const saved = this.record(paper);
      if (!meta || meta.zotero || links.has(paper) || saved?.ready) continue;
      const data = await s.read(PathUtils.join(dir,'notes.json'), null);
      rows.push({paper, title:meta.title || paper, count:data?.notes?.length || 0, pending:!!saved});
    }
    return rows.sort((a,b) => b.count-a.count || a.title.localeCompare(b.title));
  }

  identifiers(paper, meta) {
    const doi = value => String(value || '').trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//,'');
    const arxiv = value => {
      const match = /^(?:https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/|arxiv:\s*|10\.48550\/arxiv\.)?(\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})(?:v\d+)?(?:\.pdf)?\/?$/i.exec(value || '');
      return match?.[1].toLowerCase();
    };
    const url = String(meta.abs_url || meta.url || '');
    return {doi:doi(meta.doi), arxiv:arxiv(paper) || arxiv(url) || arxiv(doi(meta.doi)), url};
  }

  async matchingParent(libID, source) {
    if (!source.doi && !source.arxiv && !source.url) return null;
    const matches = [];
    for (const item of await Zotero.Items.getAll(libID, true, false)) {
      if (!item.isRegularItem() || item.deleted) continue;
      const extra = item.getField('extra') || '';
      const arxiv = extra.match(/^arXiv:\s*([^\s]+)/im)?.[1] || item.getField('archiveID');
      const id = this.identifiers(arxiv, {doi:item.getField('DOI'),url:item.getField('url')});
      if ((source.doi && id.doi === source.doi) || (source.arxiv && id.arxiv === source.arxiv) ||
          (source.url && id.url === source.url)) matches.push(item);
    }
    if (matches.length > 1) throw this.error('multipleParents');
    return matches[0];
  }

  async importPaper(paper, col, selected, links) {
    const s = this.service;
    if (!/^[\w-][\w.-]{0,119}$/.test(paper)) throw this.error('invalidNotes');
    const dir = PathUtils.join(s.papers, paper);
    const meta = await s.read(PathUtils.join(dir,'meta.json'));
    if (meta.zotero || links.has(paper)) throw this.error('alreadyLinked');
    const id = this.id(paper);
    const records = s.state.imports ||= {};
    let record = records[id];
    if (record?.ready) return;
    if (!record && !col && !selected) throw this.error('chooseCollection');
    if (record && (selected ? selected.key !== record.item || selected.libraryID !== record.libraryID || record.collectionKey :
        !col || col.key !== record.collectionKey || col.libraryID !== record.libraryID)) {
      const target = record.collectionKey && Zotero.Collections.getByLibraryAndKey(record.libraryID, record.collectionKey);
      throw new Error(s.l10n.text('retryTarget', target?.name || record.item));
    }
    const libID = record?.libraryID || selected?.libraryID || col?.libraryID;
    const lib = libID && Zotero.Libraries.get(libID);
    if (!lib?.editable || !['user','group'].includes(lib.libraryType)) throw this.error('readOnly');
    if (record?.collectionKey) col = Zotero.Collections.getByLibraryAndKey(libID, record.collectionKey);
    if ((!record && !selected || record?.collectionKey) &&
        (!col || col.deleted || col.libraryID !== libID)) throw this.error('chooseCollection');
    if (selected && (!selected.isRegularItem() || selected.deleted)) throw this.error('chooseItem');
    await lib.waitForDataLoad('item');
    const source = this.identifiers(paper, meta);
    if (!record) {
      const existing = selected || await this.matchingParent(libID, source);
      record = {libraryID:libID, item:existing?.key || Zotero.Utilities.generateObjectKey(),
        create:!existing, collectionKey:selected ? null : col.key, ready:false};
      records[id] = record;
    }
    // Reserve the target key before creating anything, including on a retry after a failed write.
    await s.persist();
    let parent = Zotero.Items.getByLibraryAndKey(libID, record.item);
    if (parent?.deleted || (parent && !parent.isRegularItem()) || (!parent && !record.create)) throw this.error('missingSource');
    if (!parent) {
      parent = new Zotero.Item(source.arxiv ? 'preprint' : 'document');
      parent.libraryID = libID;
      parent.key = record.item;
      await parent.loadPrimaryData();
      parent.setField('title', meta.title || paper);
      if (source.url) parent.setField('url',source.url);
      if (meta.date) parent.setField('date',meta.date);
      if (source.arxiv) {
        parent.setField('repository','arXiv');
        parent.setField('archiveID',source.arxiv);
      }
      if (source.doi) {
        if (Zotero.ItemFields.isValidForType(Zotero.ItemFields.getID('DOI'), parent.itemTypeID)) parent.setField('DOI',source.doi);
        else parent.setField('extra','DOI: ' + source.doi);
      }
      const authors = Array.isArray(meta.authors) ? meta.authors : [];
      parent.setCreators(authors.filter(a => typeof a === 'string' && a.trim())
        .map(a => Zotero.Utilities.cleanAuthor(a,'author',a.includes(','))));
    }
    if (record.collectionKey) {
      parent.addToCollection(col.id);
      await parent.saveTx();
    }
    const file = PathUtils.join(dir,'source.pdf');
    if (record.create && lib.filesEditable && await IOUtils.exists(file)) {
      const pdf = await s.attachment(parent,dir);
      if (!pdf.item && !parent.getAttachments().length) {
        await Zotero.Attachments.importFromFile({file,parentItemID:parent.id});
      }
    }
    record.ready = true;
    try { await s.persist(); } catch (error) { record.ready = false; throw error; }
  }

  async apply(papers, collectionID, selected) {
    const s = this.service;
    if (s.running || s.changingLibrary) throw this.error('waitTransfer');
    s.changingLibrary = true;
    const errors = [];
    let count = 0;
    try {
      const col = collectionID ? Zotero.Collections.get(collectionID) : null;
      if (selected && papers.length !== 1) throw this.error('chooseItem');
      const links = await s.linksByPaper();
      for (const paper of new Set(papers)) {
        try { await this.importPaper(paper,col,selected,links); count++; }
        catch (error) { errors.push(paper + ' — ' + error.message); }
      }
    } finally { s.changingLibrary = false; }
    if (count) await s.sync({manual:true});
    return {count, errors};
  }
};
