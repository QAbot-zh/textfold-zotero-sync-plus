const assert = require('node:assert/strict');
const c = require('./core.js');
assert.equal(c.normalized('oﬃce – Zeilen-\numbruch'),'officezeilenumbruch');
const chars = [...'One unique passage in this document.'].map((s,i)=>({c:s,inlineRect:[i,30,i+1,40]}));
const spans=c.matches(c.pageIndex(chars),'One unique passage in this document.');
assert.deepEqual(spans,[{start:0,end:35}]);
assert.equal(c.selection(chars,0,35,2).position.pageIndex,2);
assert.equal(c.matches(c.pageIndex([...chars,...chars]),'One unique passage in this document.').length,2);
assert.equal(c.matches(c.pageIndex(chars),'tiny').length,0);
assert.throws(()=>c.selection([{c:'x',inlineRect:[1,3,0,4]}],0,1,0));
assert.equal(c.decision({source:'a',target:'b'},{},'b','a'),'unchanged');
assert.equal(c.decision({source:'a',target:'b'},{},'b','new'),'update');
assert.equal(c.decision({source:'a',target:'b'},{},'manual edit','new'),'conflict');
assert.equal(c.decision({source:'a',target:'b'},{deleted:true},'b','a'),'deleted');
assert.equal(c.decision({source:'a',target:'b'},null,null,'a'),'deleted');
const note={id:'n-one',kind:'ask',text:'<script>unsafe</script>',thread:[{q:'Question',a:'Answer [[u1]]'}]};
assert(c.noteHTML('paper',note,'Whole paper').includes('&lt;script&gt;'));
assert(!c.noteHTML('paper',note).includes('<script>'));
assert.equal(c.sourceSignature({...note,updated:'old'}),c.sourceSignature({...note,updated:'new'}));
assert.notEqual(c.sourceSignature(note),c.sourceSignature({...note,text:'edited'}));
console.log('15 checks passed: matching, ambiguity, geometry, idempotency, conflict/deletion handling, HTML escaping.');

const map=c.validateCodeColors([['#barrier','#ff6666'], ['Method','#2EA8E5'], ['#Klima/ÖPNV','#5fb236']]);
assert.deepEqual(c.noteCoding({text:'Context #method\n\n#BARRIER #Method #unknown #method'},map),
  {tags:['barrier','method','unknown'],color:'#ff6666'});
assert.deepEqual(c.noteCoding({text:'#Klima/ÖPNV'},map),{tags:['klima/öpnv'],color:'#5fb236'});
assert.deepEqual(c.noteCoding({text:'A prose mention of #method'},map),{tags:['method'],color:'#2ea8e5'});
assert.deepEqual(c.noteCoding({text:'See #method for details. #unknown'},map),
  {tags:['unknown','method'],color:null});
assert.deepEqual(c.noteCoding({text:'See #method for details.\n#unknown #barrier #method  '},map),
  {tags:['unknown','barrier','method'],color:'#ff6666'});
assert.deepEqual(c.noteCoding({text:'Memo',thread:[{a:'#method'}]},map),{tags:[],color:null});
assert.throws(()=>c.validateCodeColors([['#method','cyan']]), /Zotero palette/);
assert.throws(()=>c.validateCodeColors([['#method','#ff6666'], ['METHOD','#2ea8e5']]), /already exists/);
assert.deepEqual(c.validateCodeColors([]),{});
const groupedRows = [['#方法，Method、Methode','#5fb236'], ['流程','#5fb236']];
const groupedColors = c.validateCodeColors(groupedRows);
const groups = groupedRows.map(([text]) => c.ruleKeywords(text));
assert.deepEqual(c.colorRuleRows({codeColors:groupedColors,codeColorGroups:groups}),
  [['方法, method, methode','#5fb236'], ['流程','#5fb236']]);
assert.deepEqual(c.colorRuleRows({codeColors:map}), Object.entries(map));
assert.deepEqual(c.noteCoding({text:'An example #METHOD'},groupedColors),{tags:['method'],color:'#5fb236'});
assert.deepEqual(c.noteCoding({text:'一个例子 #方法'},groupedColors),{tags:['方法'],color:'#5fb236'});
assert.throws(()=>c.validateCodeColors([['， ；','#5fb236']]), /valid hashtag/);
assert.throws(()=>c.validateCodeColors([...groupedRows,['METHOD','#ff6666']]), /already exists/);

assert.deepEqual(c.noteCoding({text:'Windows comment\r\nSee (#Method), #Tag.\r\nExtra line.'},map),
  {tags:['method','tag'],color:null});
assert.deepEqual(c.noteCoding({text:'#tag'}),{tags:['tag'],color:null});
assert.deepEqual(c.noteCoding({text:'https://example.com?q=#method [ref](#method) \\#method `#method`'}),{tags:[],color:null});
assert.equal(c.annotationComment({text:'Mein Kommentar'}), 'Mein Kommentar');
assert.equal(c.annotationComment({text:'去噪扩散概率模型 #note'}), '去噪扩散概率模型 #note');
assert.equal(c.annotationComment({text:'#note #方法'}), '#note #方法');
assert.equal(c.annotationComment({text:'See #method in the text.\n\n#note #方法\n'}), 'See #method in the text.\n\n#note #方法\n');
assert.equal(c.annotationComment({text:'Keep \x60#literal\x60 and https://example.org/#note'}), 'Keep \x60#literal\x60 and https://example.org/#note');
assert.deepEqual(c.noteCoding({text:'去噪扩散概率模型 #note'}).tags, ['note']);
const taggedNote = {id:'n1', text:'comment #note'};
assert.ok(c.noteHTML('paper', taggedNote).includes('comment #note'));
assert.equal(JSON.parse(c.sourceSignature(taggedNote, true)).annotationFormat, 5);
assert.equal(Object.hasOwn(JSON.parse(c.sourceSignature(taggedNote)), 'commentFormat'), false);

const asPage = text => {
  const chars = Array.from(text, c => ({c}));
  return {chars, index:c.pageIndex(chars)};
};
const sentence = 'These sections describe DDPMs in detail.';
const pages = [asPage('Compare iDDPM and DDPM elsewhere.'), asPage(sentence)];
const hit = c.selectedSpan(pages, {text:'DDPM', sentence});
assert.equal(hit.page, 1);
assert.equal(sentence.slice(hit.start, hit.end), 'DDPM');
assert.equal(c.selectedSpan([pages[1],pages[1]], {text:'DDPM',sentence}), null);
assert.equal(c.selectedSpan(pages, {text:'nope',sentence}), null);
assert.equal(c.selectedSpan([asPage('iDDPM')], {text:'DDPM'}), null);
const context = 'This code is fast; that code is slow.';
const byContext = c.selectedSpan([asPage(context)], {text:'code',prefix:'that ',suffix:' is slow.'});
assert.equal(byContext.start, context.lastIndexOf('code'));
