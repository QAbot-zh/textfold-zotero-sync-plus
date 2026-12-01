const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const bootstrap = fs.readFileSync(path.join(__dirname, 'bootstrap.js'), 'utf8');
const platforms = {
  Darwin: {paths: path.posix, home: '/Users/Test User', root: '/Users/Test User/Library/Application Support/TextFold'},
  WINNT: {paths: path.win32, home: 'C:\\Users\\Test User', root: 'C:\\Users\\Test User\\AppData\\Local\\TextFold'},
};

function createHost(platform, {env = {}, config, available = [], locale = 'en-US'} = {}) {
  const {paths, home, root} = platforms[platform];
  const profile = paths.join(home, 'profile');
  const directory = paths.join(profile, 'textfold-zotero-sync');
  const files = new Map();
  if (config) files.set(paths.join(directory, 'config.json'), JSON.stringify(config));
  const Zotero = {locale, initializationPromise: Promise.resolve(), getMainWindows: () => []};
  const requests = [];
  Zotero.HTTP = {request: async (_method, url) => {
    requests.push(url);
    return {responseText: '{"sections":[]}'};
  }};
  const nativeFolder = {file: null, outcome: 1};
  class FilePicker {
    modeGetFolder = 2;
    returnOK = 0;
    get file() { return nativeFolder.file; }
    init(_window, _title, mode) { assert.equal(mode, this.modeGetFolder); }
    async show() { return nativeFolder.outcome; }
  }
  const Services = {
    appinfo: {OS: platform},
    env: {get: name => env[name] || ''},
    dirsvc: {get: () => ({path: home})},
    scriptloader: {loadSubScript(name, target) {
      const filename = path.join(__dirname, name);
      if (!vm.isContext(target)) vm.createContext(target);
      vm.runInContext(fs.readFileSync(filename, 'utf8'), target, {filename});
    }},
  };
  const IOUtils = {
    makeDirectory: async () => {},
    readUTF8: async name => {
      if (!files.has(name)) throw Object.assign(new Error('Missing file'), {name:'NotFoundError'});
      return files.get(name);
    },
    writeUTF8: async (name, value) => {files.set(name, value);},
    exists: async name => available.includes(name) || files.has(name),
    stat: async name => ({type: available.includes(name) ? 'directory' : 'regular'}),
    getChildren: async name => {
      assert(available.includes(name));
      return available.filter(child => paths.dirname(child) === name);
    },
  };
  const context = vm.createContext({
    Zotero, IOUtils, PathUtils:{join:paths.join,filename:paths.basename,profileDir:profile}, Services, TextDecoder, URL, Ci:{},
    ChromeUtils:{importESModule: path => path.endsWith('Timer.sys.mjs')
      ? {setTimeout: () => 1, clearTimeout: () => {}}
      : {FilePicker}},
  });
  vm.runInContext(bootstrap,context);
  return {async start() {await context.startup({rootURI:''});return Zotero.TextFoldZoteroSync;}, files, directory, root, paths, requests, nativeFolder, zotero:Zotero};
}

for (const [platform, {paths, root}] of Object.entries(platforms)) {
  test(platform + ' starts with the documented TextFold directory', async () => {
    const host = createHost(platform, {
      env: {LOCALAPPDATA:'C:\\Users\\Test User\\AppData\\Local'},
      available: [paths.join(root, 'papers')],
    });
    const service = await host.start();
    assert.equal(service.libraryRoot, root);
    assert.equal(service.config.enabled, false);
    assert.equal((await service.sync()).status, 'ok');
    host.files.set(paths.join(root, 'server.json'), '{"url":"http://127.0.0.1:31917"}');
    await service.document('example');
    assert.deepEqual(host.requests, ['http://127.0.0.1:31917/api/doc/example?lang=en']);
  });

  test(platform + ' refreshes only its own unchanged PDF annotation without creating a duplicate', async () => {
    const host = createHost(platform);
    const service = await host.start();
    const note = {id:'n-example', kind:'note', text:'Eigenes Memo'};
    const uri = service.core.uri('paper', note.id);
    const parent = {key:'PARENT', libraryID:1};
    const attachment = {key:'PDF'};
    const geometry = {text:'Original passage', position:{pageIndex:7, rects:[[0, 0, 10, 10]]}};
    const hash = value => createHash('md5').update(value).digest('hex');
    let saved;
    let item;
    let writes = 0;
    const {zotero} = host;
    zotero.Utilities = {Internal:{md5:hash}};
    zotero.Items = {getByLibraryAndKey: () => item};
    zotero.Annotations = {
      toJSONSync: () => saved,
      saveFromJSON: async (pdf, json) => {
        assert.equal(pdf, attachment);
        writes++;
        saved = json;
        item = {
          key:json.key, libraryID:1, parentKey:pdf.key, parentItem:pdf, isAnnotation:() => true,
          annotationPosition:JSON.stringify(json.position), annotationComment:json.comment,
          annotationText:json.text, annotationColor:json.color, getTags:() => json.tags,
          getRelations:() => ({}), toJSON:() => json,
        };
        return item;
      },
    };
    service.quotations = async () => ['Original passage'];
    service.locate = async () => geometry;
    const transfer = () => service.transfer('paper', {}, note, parent, {item:attachment});
    const created = await transfer();
    assert.equal(created.result, 'created');
    assert.equal(saved.comment, 'Eigenes Memo');
    assert.equal(saved.tags.length, 0);
    assert.equal((await transfer()).result, 'unchanged');

    // Reproduce a previously imported annotation and its original saved fingerprints.
    item.annotationComment = 'TextFold\n\nEigenes Memo\n\nZurück zu TextFold: ' + uri;
    saved.tags = [{name:'TextFold'}, {name:'Methode'}];
    const entry = service.state.entries[uri];
    entry.source = hash(service.core.sourceSignature(note));
    entry.target = hash(service.itemState(item));
    const migrated = await transfer();
    assert.equal(migrated.result, 'updated');
    assert.equal(migrated.key, created.key);
    assert.equal(saved.comment, 'Eigenes Memo');
    assert.equal(saved.tags.map(tag => tag.name).join(), 'Methode');
    assert.equal(saved.position.pageIndex, 7);
    assert.equal((await transfer()).result, 'unchanged');

    // A legacy wide highlight is narrowed in place, including one with no comment.
    note.kind = 'highlight';
    note.text = '';
    note.anchor = {quote:{exact:'PDF'}};
    service.state.entries[uri].anchor = hash(service.core.stable(note.anchor));
    delete service.state.entries[uri].preciseRange;
    service.quotations = async (_paper, _note, previous) => {
      assert.equal(previous, 'Original passage');
      return [{text:'PDF'}];
    };
    service.locate = async () => ({...geometry, text:'PDF'});
    service.config.defaultColor = '#ffd400';
    assert.equal((await transfer()).result, 'updated');
    assert.equal(saved.key, created.key);
    assert.equal(saved.comment, '');
    assert.equal(saved.text, 'PDF');
    assert.equal(saved.color, '#ffd400');
    service.config.codeColors = {note:'#f19837'};
    note.text = 'A comment #note';
    assert.equal((await transfer()).result, 'updated');
    assert.equal(saved.comment, 'A comment #note');
    assert.equal(saved.color, '#f19837');
    assert.ok(saved.tags.some(tag => tag.name === 'note'));
    assert.equal((await transfer()).result, 'unchanged');
    // A 1.2.6 annotation has the tag but a stripped comment.
    item.annotationComment = 'A comment';
    saved.comment = 'A comment';
    const legacySource = JSON.parse(service.core.sourceSignature(note, true, {tags:['note'],color:'#f19837'}));
    legacySource.annotationFormat = 4;
    service.state.entries[uri].source = hash(service.core.stable(legacySource));
    service.state.entries[uri].target = hash(service.itemState(item));
    assert.equal((await transfer()).result, 'updated');
    assert.equal(saved.key, created.key);
    assert.equal(saved.comment, 'A comment #note');
    assert.equal((await transfer()).result, 'unchanged');
    item.annotationComment = 'In Zotero bearbeitet';
    assert.equal((await transfer()).result, 'conflict');
    assert.equal(item.annotationComment, 'In Zotero bearbeitet');
    assert.equal(writes, 5);
  });
}

test('Windows without LOCALAPPDATA can configure a folder from the menu', async () => {
  const custom = 'D:\\Meine Literatur\\TextFold';
  const host = createHost('WINNT', {available: [path.win32.join(custom, 'papers')]});
  const service = await host.start();
  assert.equal((await service.sync()).status, 'waiting-for-textfold');
  await service.chooseLibrary({alert: () => assert.fail('cancelled picker')});
  assert.equal(service.libraryRoot, null);
  host.nativeFolder.outcome = 0;
  host.nativeFolder.file = 'D:\\Wrong directory';
  await assert.rejects(service.chooseLibrary({}), /subfolder/);
  host.nativeFolder.file = custom;
  assert.equal(await service.chooseLibrary({}), custom);
  assert.equal(JSON.parse(host.files.get(host.paths.join(host.directory, 'config.json'))).libraryRoot, custom);
  assert.equal((await service.sync()).status, 'ok');
});

test('a translated word uses its aligned sentence only as context', async () => {
  const service = await createHost('WINNT').start();
  const english = 'These sections describe DDPMs in detail.';
  const chinese = '以下各节将更详细地介绍DDPM。';
  service.document = async (_id, lang = 'en') => ({
    sections:[{units:[{id:'u', sentences:[lang === 'en' ? english : chinese]}]}],
  });
  const anchor = {lang:'zh', unit:'u', sents:[0], quote:{exact:'DDPM'}};
  const word = await service.quotations('paper', {anchor});
  assert.equal(word.length, 1);
  assert.equal(word[0].text, 'DDPM');
  assert.equal(word[0].sentence, english);
  const full = await service.quotations('paper', {anchor:{...anchor, quote:{exact:chinese}}});
  assert.equal(full[1].text, english);
});

test('unlinked papers require an explicit destination; linking an existing item preserves its collections', async () => {
  const root = platforms.WINNT.root;
  const papers = path.win32.join(root,'papers');
  const paper = '2401.01234';
  const dir = path.win32.join(papers,paper);
  const host = createHost('WINNT',{env:{TEXTFOLD_DATA:root},available:[papers,dir]});
  host.files.set(path.win32.join(dir,'meta.json'),JSON.stringify({title:'A paper',id:paper}));
  const service = await host.start();
  const memberships = [15];
  const collection = {id:16,key:'COL22222',libraryID:1,name:'Nested collection'};
  const item = {key:'REF22222',libraryID:1,isRegularItem:()=>true,
    getField:key => key === 'url' ? 'https://arxiv.org/abs/2401.01234v2' : '',
    addToCollection:id=>memberships.push(id),saveTx:async()=>{}};
  const lib = {libraryID:1,libraryType:'user',editable:true,waitForDataLoad:async()=>{}};
  host.zotero.Libraries = {get:()=>lib};
  host.zotero.Collections = {get:()=>collection,getByLibraryAndKey:()=>collection};
  host.zotero.Items = {getAll:async()=>[item],getByLibraryAndKey:()=>item};
  assert.equal((await service.imports.candidates())[0].paper,paper);
  assert.equal((await service.sync({manual:true})).results.length,0);
  assert.equal((await service.imports.apply([paper],null,null)).errors.length,1);
  assert.equal(service.imports.record(paper),undefined);
  assert.equal((await service.imports.apply([paper],null,item)).count,1);
  assert.deepEqual(memberships,[15]);
  assert.equal((await service.imports.candidates()).length,0);
  // A second TextFold source matching the same arXiv ID joins the requested collection.
  const alias = 'pdf-alias';
  host.files.set(path.win32.join(papers,alias,'meta.json'),JSON.stringify({title:'Same paper',abs_url:'https://arxiv.org/pdf/2401.01234.pdf'}));
  assert.equal((await service.imports.apply([alias],16,null)).count,1);
  assert.deepEqual(memberships,[15,16]);
  assert.equal(service.imports.record(alias).item,item.key);
  // Ambiguous same-library matches require a choice.
  host.zotero.Items.getAll = async()=>[item,{...item,key:'REF33333'}];
  await assert.rejects(service.imports.matchingParent(1,service.imports.identifiers(paper,{})),/Multiple matching/);
});

test('a stored folder overrides the environment, resetting restores TEXTFOLD_DATA', async () => {
  const host = createHost('WINNT', {
    config: {enabled: true, interval: 5000, libraryRoot: 'D:\\Selected'},
    env: {TEXTFOLD_DATA:'E:\\Environment'},
  });
  const service = await host.start();
  assert.equal(service.libraryRoot, 'D:\\Selected');
  service.files.set('paper', 'old');
  await service.saveLibraryRoot(null);
  assert.equal(service.libraryRoot, 'E:\\Environment');
  assert.equal(service.files.size, 0);
  assert.equal(service.config.enabled, true);
});

test('sync resolves an online paper from the library index and detects ambiguous links', async () => {
  const root = platforms.WINNT.root;
  const papers = path.win32.join(root, 'papers');
  const dir = path.win32.join(papers, '2303.04137');
  const host = createHost('WINNT', {env:{TEXTFOLD_DATA:root}, available:[papers, dir]});
  const index = host.paths.join(root, 'zotero.json');
  const metadata = host.paths.join(dir, 'meta.json');
  const record = {paper:'2303.04137'};
  host.files.set(metadata, JSON.stringify({id:record.paper}));
  host.files.set(host.paths.join(dir, 'notes.json'), JSON.stringify({
    format:'textfold/notes', version:1, paper:{id:record.paper}, notes:[{id:'n-one', text:'Example'}],
  }));
  host.zotero.Libraries = {userLibraryID:1, get:() => ({editable:true})};
  host.zotero.Users = {getCurrentUserID:() => 7};
  host.zotero.Groups = {getLibraryIDFromGroupID:() => 2};
  host.zotero.Items = {getByLibraryAndKey:(libraryID, key) => ({libraryID, key, isRegularItem:() => true})};
  const service = await host.start();
  const targets = [];
  service.transfer = async (paper, meta, note, parent) => {
    targets.push([parent.libraryID, parent.key, note.id]);
    return {result:'created', uri:service.core.uri(paper, note.id)};
  };
  const userLink = {'users/0/LTG2KX5Z':record};
  assert.equal((await service.sync()).results.length, 0);
  host.files.set(index, JSON.stringify(userLink));
  assert.equal((await service.sync({manual:true})).results.length, 1);
  assert.deepEqual(targets, [[1, 'LTG2KX5Z', 'n-one']]);
  assert.equal((await service.sync()).results.length, 0);
  const groupLink = {'groups/123/ABCDE234':record};
  host.files.set(index, JSON.stringify({...userLink, ...groupLink}));
  assert.equal((await service.sync()).status, 'attention');
  assert.equal(targets.length, 1);
  host.files.set(index, JSON.stringify(groupLink));
  assert.equal((await service.sync()).results.length, 1);
  assert.deepEqual(targets[1], [2, 'ABCDE234', 'n-one']);
  host.files.set(metadata, JSON.stringify({zotero:{library:'users/0', item:'LTG2KX5Z'}}));
  assert.equal((await service.sync()).results.length, 1);
  assert.deepEqual(targets[2], targets[0]);
});

for (const [locale, action, header] of [
  ['zh-CN', '立即同步', '问题：'],
  ['en-GB', 'Transfer now', 'Question: '],
  ['de-AT', 'Jetzt übertragen', 'Frage: '],
  ['fr-FR', 'Transfer now', 'Question: '],
]) {
  test(locale + ' localizes the menu, preferences and generated question labels', async () => {
    const service = await createHost('WINNT', {locale}).start();
    const labels = [];
    const element = () => ({
      append() {}, addEventListener() {},
      setAttribute(name, value) { if (name === 'label') labels.push(value); },
    });
    service.addMenu({document: {
      getElementById: id => id === 'menu_ToolsPopup' ? element() : null,
      createXULElement: element,
    }});
    assert.equal(labels.at(-1), action);
    const pane = fs.readFileSync(path.join(__dirname, 'preferences.xhtml'), 'utf8');
    for (const [, key] of pane.matchAll(/data-tfz-text="([^"]+)"/g)) {
      assert.ok(service.l10n.text(key).trim());
    }
    assert.equal(service.core.annotationComment({ask:{q:'$& <原文>'}}), header + '$& <原文>');
    assert.equal(service.l10n.savedReason('Notiz zum gesamten Dokument.'), service.l10n.text('wholeDocument'));
  });
}
