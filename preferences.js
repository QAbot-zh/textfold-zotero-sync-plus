(() => {
  function collectionPicker(get, make, t, onSelect) {
    const trigger = get('collection'), panel = get('picker'), search = get('search'), list = get('folders');
    let rows = [], byID = new Map();
    const expanded = new Set();
    search.placeholder = t('searchCollections');
    search.setAttribute('aria-label', search.placeholder);

    const close = () => {
      panel.hidden = true;
      trigger.setAttribute('aria-expanded','false');
    };
    const select = row => {
      trigger.value = row ? String(row.id) : '';
      trigger.textContent = row?.name || t('chooseCollection');
      trigger.setAttribute('aria-label', t('targetCollection') + ' · ' + trigger.textContent);
      close();
    };
    const choice = (row, result) => {
      const button = make('button');
      button.type = 'button';
      button.className = 'tfz-choice';
      button.textContent = row.label;
      button.title = row.name;
      button.setAttribute('aria-pressed', String(String(row.id) === trigger.value));
      if (result) {
        const path = make('small');
        path.textContent = row.parentPath;
        button.append(path);
      }
      button.addEventListener('click', () => { select(row); onSelect(); trigger.focus(); });
      return button;
    };
    const render = () => {
      list.replaceChildren();
      const query = search.value.trim().toLocaleLowerCase();
      if (query) {
        const terms = query.split(/\s+/);
        const hits = rows.filter(row => terms.every(term => row.name.toLocaleLowerCase().includes(term)));
        // A matching folder name comes before descendants whose ancestor matched.
        hits.sort((a,b) => Number(b.label.toLocaleLowerCase().includes(query)) - Number(a.label.toLocaleLowerCase().includes(query)));
        for (const row of hits) list.append(choice(row,true));
      } else {
        const children = new Map();
        const libraries = new Map();
        for (const row of rows) {
          const lib = 'lib-' + row.libraryID;
          libraries.set(lib,row.libraryName);
          const parent = row.parentID || lib;
          if (!children.has(parent)) children.set(parent,[]);
          children.get(parent).push(row);
        }
        const branch = (container, key, label, row) => {
          const line = make('div');
          line.className = 'tfz-branch';
          container.append(line);
          if (!children.has(key)) {
            line.classList.add('tfz-leaf');
            line.append(choice(row,false));
            return;
          }
          const toggle = make('button');
          toggle.type = 'button';
          toggle.className = row ? 'tfz-twist' : 'tfz-library';
          toggle.setAttribute('aria-label',label);
          if (!row) toggle.textContent = label;
          const group = make('div');
          group.className = 'tfz-children';
          const open = value => {
            toggle.setAttribute('aria-expanded',String(value));
            group.hidden = !value;
            if (value && !group.children.length) {
              for (const child of children.get(key)) branch(group,child.id,child.label,child);
            }
          };
          toggle.addEventListener('click', () => {
            const value = group.hidden;
            if (value) expanded.add(key); else expanded.delete(key);
            open(value);
          });
          line.append(toggle);
          if (row) line.append(choice(row,false));
          container.append(group);
          open(expanded.has(key));
        };
        for (const [id,label] of libraries) branch(list,id,label);
      }
      if (!list.children.length) list.textContent = t('noCollections');
    };
    trigger.addEventListener('click', () => {
      if (!panel.hidden) { close(); return; }
      search.value = '';
      let row = byID.get(Number(trigger.value));
      if (row) expanded.add('lib-' + row.libraryID);
      while (row?.parentID) { expanded.add(row.parentID); row = byID.get(row.parentID); }
      render();
      panel.hidden = false;
      trigger.setAttribute('aria-expanded','true');
      search.focus();
      list.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:'nearest'});
    });
    search.addEventListener('input',render);
    panel.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); trigger.focus(); }
    });
    return {
      close,
      load(items, previous) {
        rows = items;
        byID = new Map(rows.map(row => [row.id,row]));
        if (!expanded.size && rows.length) expanded.add('lib-' + rows[0].libraryID);
        select(byID.get(Number(previous)));
      },
    };
  }

  const init = root => {
    const service = Zotero.TextFoldZoteroSync;
    const {text: t, savedReason, locale} = service.l10n;
    for (const node of root.querySelectorAll('[data-tfz-text]')) {
      node.textContent = t(node.dataset.tfzText);
    }
    const get = id => root.querySelector('#tfz-' + id);
    const make = name => document.createElementNS('http://www.w3.org/1999/xhtml', name);
    const rules = get('rules');
    let saving = false;
    let working = false;
    let rowID = 0;
    let scannedRoot;
    const selectedPapers = () => [...get('candidates').querySelectorAll('input:checked')].map(box => box.value);
    const importButtons = () => {
      const count = selectedPapers().length;
      get('scan').disabled = working;
      get('import').disabled = working || !count || !get('collection').value;
      get('link').disabled = working || count !== 1;
      get('collection').disabled = working;
      if (working) picker.close();
      for (const box of get('candidates').querySelectorAll('input')) box.disabled = working;
    };
    const picker = collectionPicker(get, make, t, importButtons);
    const chipNames = row => [...row.querySelectorAll('[data-keyword]')].map(chip => chip.dataset.keyword);
    const values = () => [...rules.children].map(row => [
      [...chipNames(row), row.querySelector('input[type="text"]').value].filter(Boolean).join(', '),
      row.querySelector('input:checked').value,
    ]);
    const saved = () => service.core.colorRuleRows(service.config);
    const savedDefault = () => service.config.defaultColor || service.core.colors.purple;
    const defaultColor = () => get('default-palette').querySelector('input:checked').value;
    const refreshRules = () => {
      const dirty = defaultColor() !== savedDefault() || JSON.stringify(values()) !== JSON.stringify(saved());
      get('empty').hidden = !!rules.children.length;
      get('save').disabled = !dirty || saving;
      get('reset').disabled = !dirty || saving;
      get('add').disabled = saving;
      for (const control of rules.querySelectorAll('input, button')) control.disabled = saving;
      for (const control of get('default-palette').querySelectorAll('input')) control.disabled = saving;
    };
    const message = (id, value, error = false) => {
      get(id).dataset.error = String(error);
      get(id).textContent = value;
    };
    const showReport = report => {
      if (report.status === 'ok') {
        message('sync-status', t('checked', report.results.length));
      } else if (report.status === 'attention' || report.status === 'busy') {
        message('sync-status', t(report.status));
      }
    };
    const refresh = () => {
      const entries = Object.values(service.state.entries);
      get('annotations').textContent = entries.filter(entry => entry.kind === 'annotation').length;
      get('notes').textContent = entries.filter(entry => entry.kind === 'note').length;
      get('auto').checked = !!service.config.enabled;
      get('folder').textContent = service.libraryRoot || t('noFolder');
      get('default').disabled = working || !service.config.libraryRoot;
      for (const id of ['sync', 'auto', 'choose']) get(id).disabled = working;
      const report = service.report;
      get('import-panel').hidden = scannedRoot !== service.libraryRoot || !get('candidates').children.length;
      importButtons();
      get('time').textContent = report.time ? new Date(report.time).toLocaleString(locale) : '–';
      const messages = [
        ...Object.values(service.state.issues).map(issue => issue.title + ' – ' + savedReason(issue.reason)),
        ...(report.errors || []).map(issue => issue.paper + ' – ' + issue.error),
      ];
      get('issues').hidden = !messages.length;
      get('issues-title').textContent = t('issueCount', messages.length);
      get('issues-list').replaceChildren(...messages.map(value => {
        const item = make('li');
        item.textContent = value;
        return item;
      }));
      if (report.status === 'waiting-for-textfold') message('sync-status', t('missingData'), true);
    };
    const inputChanged = () => { message('rule-status', ''); refreshRules(); };
    const palette = (color, label) => {
      const group = make('div');
      group.className = 'tfz-color';
      group.setAttribute('role', 'radiogroup');
      group.setAttribute('aria-label', label);
      const name = 'tfz-color-' + ++rowID;
      for (const [key, hex] of Object.entries(service.core.colors)) {
        const swatch = make('input');
        swatch.type = 'radio';
        swatch.name = name;
        swatch.value = hex;
        swatch.checked = hex === color;
        swatch.title = t(key);
        swatch.setAttribute('aria-label', t(key));
        swatch.style.setProperty('--tfz-swatch', hex);
        swatch.addEventListener('change', inputChanged);
        group.append(swatch);
      }
      return group;
    };
    const keywordEditor = keywords => {
      const editor = make('div');
      editor.className = 'tfz-keywords';
      const input = make('input');
      input.type = 'text';
      input.placeholder = t('exampleTag');
      input.setAttribute('aria-label', t('hashtag'));
      editor.append(input);
      const addChip = name => {
        const chip = make('span');
        chip.className = 'tfz-chip';
        chip.dataset.keyword = name;
        const label = make('span');
        label.textContent = name;
        const remove = make('button');
        remove.type = 'button';
        remove.textContent = '×';
        remove.title = t('removeKeyword',name);
        remove.setAttribute('aria-label', remove.title);
        remove.addEventListener('click', () => {
          chip.remove();
          input.focus();
          inputChanged();
        });
        chip.append(label, remove);
        editor.insertBefore(chip,input);
      };
      const commit = () => {
        if (!input.value.trim()) return;
        try {
          const names = service.core.validatedRuleKeywords(input.value);
          const existing = new Set([...rules.querySelectorAll('[data-keyword]')].map(chip => chip.dataset.keyword));
          for (const name of names) {
            if (existing.has(name)) throw new Error(t('duplicateTag',name));
            existing.add(name);
          }
          names.forEach(addChip);
          input.value = '';
          inputChanged();
        } catch (error) { message('rule-status', error.message, true); }
      };
      service.core.ruleKeywords(keywords).forEach(addChip);
      input.addEventListener('input', inputChanged);
      input.addEventListener('keydown', event => {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          commit();
        } else if (event.key === 'Backspace' && !input.value) {
          editor.querySelector('[data-keyword]:last-of-type button')?.focus();
        }
      });
      input.addEventListener('paste', event => {
        const text = event.clipboardData?.getData('text/plain');
        if (!text || service.core.ruleKeywords(text).length < 2) return;
        event.preventDefault();
        input.setRangeText(text.replace(/[\r\n]+/g,' '),input.selectionStart,input.selectionEnd,'end');
        inputChanged();
        commit();
      });
      input.addEventListener('blur', commit);
      editor.addEventListener('click', event => { if (event.target === editor) input.focus(); });
      return editor;
    };
    const addRow = (tag = '', color = '#ffd400', focus = false) => {
      const row = make('div');
      row.className = 'tfz-rule';
      const editor = keywordEditor(tag);
      row.style.setProperty('--tfz-rule-color',color);
      const swatches = palette(color, t('palette'));
      swatches.addEventListener('change', event => row.style.setProperty('--tfz-rule-color',event.target.value));
      const remove = make('button');
      remove.type = 'button';
      remove.textContent = t('remove');
      remove.className = 'tfz-quiet';
      remove.addEventListener('click', () => {
        const next = row.nextElementSibling || row.previousElementSibling;
        row.remove();
        inputChanged();
        (next?.querySelector('input') || get('add')).focus();
      });
      row.append(editor, swatches, remove);
      rules.append(row);
      if (focus) editor.querySelector('input').focus();
    };
    const load = () => {
      get('default-palette').querySelector('.tfz-color')?.remove();
      get('default-palette').append(palette(savedDefault(), t('defaultColor')));
      rules.replaceChildren();
      for (const [tag, color] of saved()) addRow(tag, color);
      refreshRules();
    };
    const run = async callback => {
      working = true;
      message('sync-status', '');
      refresh();
      try { await callback(); }
      catch (error) { message('sync-status', error.message, true); }
      finally { working = false; refresh(); }
    };
    const scan = async () => {
      const sourceRoot = service.libraryRoot;
      const rows = await service.imports.candidates();
      const select = get('collection');
      const selectedCollections = Zotero.getActiveZoteroPane()?.getSelectedCollections() || [];
      const previous = select.value || (selectedCollections.length === 1 && selectedCollections[0].id);
      picker.load(service.imports.collections(),previous);
      get('candidates').replaceChildren(...rows.map(row => {
        const label = make('label');
        const box = make('input');
        box.type = 'checkbox';
        box.value = row.paper;
        const text = make('span');
        text.textContent = row.title + ' · ' + t('notesCount', row.count) + (row.pending ? ' · ' + t('pendingImport') : '');
        label.append(box,text);
        return label;
      }));
      scannedRoot = sourceRoot;
      return rows.length;
    };
    get('scan').addEventListener('click', () => run(async () => {
      const count = await scan();
      message('import-status', count ? '' : t('noCandidates'));
    }));
    get('candidates').addEventListener('change', importButtons);
    const applyImport = async link => {
      const papers = selectedPapers();
      if (scannedRoot !== service.libraryRoot) throw new Error(t('scanPapers'));
      let selected;
      if (link) {
        const io = {singleSelection:true, dataOut:null};
        window.openDialog('chrome://zotero/content/selectItemsDialog.xhtml', '',
          'chrome,dialog=no,modal,centerscreen,resizable=yes', io);
        if (!io.dataOut?.length) return;
        selected = Zotero.Items.get(io.dataOut[0]);
        if (!selected?.isRegularItem() || selected.deleted) throw new Error(t('chooseItem'));
      }
      const result = await service.imports.apply(papers, link ? null : Number(get('collection').value), selected);
      await scan();
      message('import-status', [t('importCount',result.count), ...result.errors].join('\n'), !!result.errors.length);
      showReport(service.report);
    };
    get('import').addEventListener('click', () => run(() => applyImport(false)));
    get('link').addEventListener('click', () => run(() => applyImport(true)));
    get('add').addEventListener('click', () => { addRow('', '#ffd400', true); inputChanged(); });
    get('reset').addEventListener('click', () => { load(); message('rule-status', ''); });
    get('save').addEventListener('click', async () => {
      saving = true;
      message('rule-status', t('saving'));
      refreshRules();
      try {
        const report = await service.saveCodeColors(values(), defaultColor());
        load();
        const review = report.status === 'attention' || report.status === 'waiting-for-textfold';
        message('rule-status', review ? t('savedReview') : t('saved'));
      } catch (error) { message('rule-status', error.message, true); }
      finally { saving = false; refreshRules(); refresh(); }
    });
    get('sync').addEventListener('click', () => run(async () => {
      message('sync-status', t('transferring'));
      const report = await service.sync({manual:true});
      showReport(report);
    }));
    get('auto').addEventListener('change', event => {
      const enabled = event.target.checked;
      void run(() => service.enabled(enabled));
    });
    get('choose').addEventListener('click', () => run(() => service.chooseLibrary(window)));
    get('default').addEventListener('click', () => run(() => service.saveLibraryRoot(null)));
    root.addEventListener('showing', () => { refresh(); showReport(service.report); });
    load();
    refresh();
    showReport(service.report);
  };

  // Zotero loads the script before it inserts the pane fragment.
  const attach = () => {
    const root = document.getElementById('tfz-preferences');
    if (!root) return;
    observer.disconnect();
    init(root);
  };
  const observer = new MutationObserver(attach);
  observer.observe(document.documentElement, {childList:true, subtree:true});
  attach();
})();
