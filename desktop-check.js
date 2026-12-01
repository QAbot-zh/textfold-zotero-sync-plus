async function checkDesktop() {
  const timers = ChromeUtils.importESModule('resource://gre/modules/Timer.sys.mjs');
  const directory = PathUtils.parent(PathUtils.profileDir);
  const resultPath = PathUtils.join(directory, 'result.json');
  try {
    await Zotero.initializationPromise;
    for (let attempt = 0; attempt < 60; attempt++) {
      if (Zotero.TextFoldZoteroSync && Zotero.getMainWindow()?.Zotero_Tabs) break;
      await new Promise(resolve => timers.setTimeout(resolve, 500));
    }
    const service = Zotero.TextFoldZoteroSync;
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    check(service?.libraryRoot === Services.env.get('TEXTFOLD_DATA'), 'Add-on did not start in the test profile');
    const paper = 'desktop-fixture';
    const text = 'A unique scientific passage for the desktop annotation test.';
    const note = {id:'n-fixture', kind:'note', anchor:{quote:{exact:text}}, text:'Wissenschaftlicher Kommentar'};
    const paperDir = PathUtils.join(service.papers, paper);
    await IOUtils.makeDirectory(paperDir, {createAncestors:true});
    const fixture = PathUtils.join(paperDir, 'source.pdf');
    await IOUtils.copy(PathUtils.join(directory, 'fixture.pdf'), fixture);
    const item = new Zotero.Item('journalArticle');
    item.setField('title', 'Desktop annotation test');
    await item.saveTx();
    const pdf = await Zotero.Attachments.importFromFile({file:fixture, parentItemID:item.id});
    const write = (file, value) => IOUtils.writeUTF8(PathUtils.join(paperDir, file), JSON.stringify(value));
    await write('meta.json', {zotero:{library:'users/0', item:item.key}});
    await write('notes.json', {format:'textfold/notes', version:1, paper:{id:paper}, notes:[note]});
    // Use a known position in the fixture. This checks native Zotero writes and
    // migration independently of the PDF reader's graphical initialization.
    service.locate = async (attachment, quotes) => {
      check(attachment.key === pdf.key && quotes.some(quote => quote.text === text), 'Wrong PDF or quote');
      return {text, pageLabel:'1', sortIndex:'00000|000000|00060',
        position:{pageIndex:0, rects:[[72, 716, 400, 733]]}};
    };
    const sync = async expected => {
      const report = await service.sync({manual:true});
      check(report.errors.length===0 && report.results.length===1 && report.results[0].result===expected,
        JSON.stringify(report));
      return report.results[0];
    };
    const created = await sync('created');
    check(created.kind==='annotation', JSON.stringify(created));
    const annotation = Zotero.Items.getByLibraryAndKey(item.libraryID, created.key);
    check(annotation.annotationComment === note.text && annotation.getTags().length === 0,
      'New PDF annotation contains generated metadata');
    check(annotation.annotationText === text && annotation.parentKey === pdf.key, 'Wrong passage or PDF');

    const entry = service.state.entries[created.uri];
    annotation.annotationComment = 'Markiert sind die zugehörigen Originalsätze.\n\n' + note.text;
    annotation.setTags([{tag:'TextFold'}, {tag:'Methode'}]);
    await annotation.saveTx();
    const oldSource = JSON.parse(service.core.sourceSignature(note, true));
    oldSource.annotationFormat = 2;
    entry.source = service.hash(service.core.stable(oldSource));
    entry.context = 'Markiert sind die zugehörigen Originalsätze.';
    entry.target = service.hash(service.itemState(annotation));
    const updated = await sync('updated');
    check(updated.key === created.key && pdf.getAnnotations().length === 1, 'Duplicate PDF annotation');
    check(annotation.annotationComment === note.text && annotation.getTags().map(t => t.tag).join() === 'Methode',
      'Earlier annotation was not cleaned in place');
    await sync('unchanged');
    const writeNote = () => write('notes.json', {format:'textfold/notes', version:1, paper:{id:paper}, notes:[note]});
    const applyMapping = rows => service.saveCodeColors(rows);
    note.text += ' #Grenze,\r\nEin Nachsatz mit #method und #tag.';
    await writeNote();
    await sync('updated');
    check(annotation.getTags().map(t => t.tag).sort().join() === 'Methode,grenze,method,tag',
      'Unmapped or inline hashtags were not added');
    check(annotation.annotationColor === '#a28ae5', 'An unmapped tag changed the color');
    const preferences = service.openPreferences();
    const waitFor = async (read, label) => {
      for (let retry = 0; retry < 50; retry++) {
        const value = read();
        if (value) return value;
        await new Promise(resolve => timers.setTimeout(resolve, 100));
      }
      throw new Error(label);
    };
    const find = id => preferences.document.getElementById('tfz-' + id);
    await waitFor(() => find('save')?.disabled, 'TextFold preferences did not initialize');
    for (const [tag, color] of [['grenze','#ff6666'], ['method','#2ea8e5']]) {
      find('add').click();
      const row = find('rules').lastElementChild;
      const input = row.querySelector('input');
      input.value = tag;
      input.dispatchEvent(new preferences.Event('input'));
      const swatch = row.querySelector(`input[type="radio"][value="${color}"]`);
      swatch.click();
      check(swatch.checked, 'Click did not select the palette color');
    }
    find('save').click();
    await waitFor(() => find('rule-status').textContent === service.l10n.text('saved'), 'Preferences did not save the mappings');
    preferences.close();
    check(service.report.results[0].key === created.key && annotation.annotationColor === '#ff6666', 'Red did not transfer');
    check(annotation.getTags().map(t => t.tag).sort().join() === 'Methode,grenze,method,tag', 'Expected all comment tags and existing tag');
    await applyMapping([['grenze','#5fb236'], ['method','#2ea8e5']]);
    check(service.report.results[0].key === created.key && annotation.annotationColor === '#5fb236', 'Green did not transfer in place');
    await sync('unchanged');
    note.text += '\n';
    await writeNote();
    await applyMapping([]);
    check(annotation.annotationColor === '#a28ae5', 'Original color was not restored');
    check(annotation.getTags().map(t => t.tag).sort().join() === 'Methode,grenze,method,tag',
      'Removing mappings changed the comment tags');
    note.text = 'Wissenschaftlicher Kommentar #Grenze.';
    await writeNote();
    await sync('updated');
    check(annotation.getTags().map(t => t.tag).sort().join() === 'Methode,grenze',
      'Removing hashtags should remove only those added by the add-on');

    annotation.annotationComment = 'In Zotero bearbeitet';
    await annotation.saveTx();
    await sync('conflict');
    check(annotation.annotationComment === 'In Zotero bearbeitet', 'Manual edit was overwritten');
    await IOUtils.writeUTF8(resultPath, JSON.stringify({passed:true, os:Services.appinfo.OS, zotero:Zotero.version}));
  } catch (error) {
    await IOUtils.writeUTF8(resultPath, JSON.stringify({passed:false, error:String(error), stack:error.stack}));
  }
}
