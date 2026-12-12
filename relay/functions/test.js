// Local check of the relay logic with a fake Claude reply. Run: node test.js
const assert = require('assert');
const { handleAsk, buildRequest } = require('./ask');
const fake = reply => async (url, opt) => {
  fake.last = JSON.parse(opt.body); fake.headers = opt.headers;
  return { ok: true, json: async () => ({ content: [{ type: 'text', text: reply }] }) };
};
(async () => {
  const good = 'Here you go:\n{"summary":"Switch on the 24 V supply.","safety":["L1/N carry 230 V"],"steps":[{"text":"Rocker switch on","x":0.25,"y":1.4},{"text":"No spot"},{"text":""}],"confidence":"high","needs_supervisor":false}';
  let out = await handleAsk({ question: 'How do I turn it on?', image: 'AAAA', lang: 'en', cleared: true, station: { id: 'SML-0258', name: 'MT AC transfer line' }, knowledge: [{ title: 'Guide', body: 'Step one' }] }, { apiKey: 'k', fetchImpl: fake(good) });
  assert.equal(out.status, 200); assert.equal(out.answer.steps.length, 2);
  assert.equal(out.answer.steps[0].y, 1); assert.equal(out.answer.steps[1].x, undefined);
  assert.equal(out.answer.needs_supervisor, false); assert.equal(fake.headers['x-api-key'], 'k');
  assert.equal(fake.last.messages[0].content[0].type, 'image'); assert.ok(fake.last.messages[0].content[1].text.includes('VERIFIED KNOWLEDGE'));
  out = await handleAsk({ question: 'How?', cleared: false }, { apiKey: 'k', fetchImpl: fake(good) });
  assert.equal(out.answer.needs_supervisor, true, 'not cleared must force supervisor');
  assert.equal(fake.last.messages[0].content.length, 1, 'no image block without a photo');
  out = await handleAsk({ question: 'How?', cleared: true }, { apiKey: 'k', fetchImpl: fake('not json at all') });
  assert.equal(out.answer.confidence, 'low');
  out = await handleAsk({ question: '  ' }, { apiKey: 'k', fetchImpl: fake(good) }); assert.equal(out.status, 400);
  out = await handleAsk({ question: 'q', image: 'A'.repeat(4_000_000) }, { apiKey: 'k', fetchImpl: fake(good) }); assert.equal(out.status, 413);
  out = await handleAsk({ question: 'q' }, { apiKey: 'k', fetchImpl: async () => ({ ok: false, json: async () => ({ error: { message: 'bad key' } }) }) }); assert.equal(out.status, 502);
  assert.equal(buildRequest({ question: 'q', lang: 'ar' }).messages[0].content[0].text.split('\n')[0], 'LANG: ar');
  const hr = buildRequest({ question: 'and then?', image: 'BBBB', history: [
    { role: 'assistant', content: 'orphan' }, { role: 'user', content: 'How do I start it?' },
    { role: 'assistant', content: '{"summary":"Switch on the rack"}' }, { role: 'user', content: 'dangling' } ] });
  assert.deepEqual(hr.messages.map(m => m.role), ['user', 'assistant', 'user'], 'history alternates and ends before the new question');
  assert.equal(hr.messages[2].content[0].type, 'image');
  assert.ok(hr.messages[2].content[1].text.includes('QUESTION: and then?'));
  // a reply cut off by max_tokens is repaired, keeping the steps that arrived
  const cut = '{"summary":"هذه محطة FESTO","safety":["افصل الكهرباء"],"steps":[{"text":"شغّل القاطع","x":0.09,"y":0.4},{"text":"اطلب من المشرف مراجعة أسلاك التوصيل الحمراء والزرقاء بين القاطع وال';
  out = await handleAsk({ question: 'q', cleared: true }, { apiKey: 'k', fetchImpl: fake(cut) });
  assert.equal(out.answer.summary, 'هذه محطة FESTO'); assert.equal(out.answer.steps[0].x, 0.09); assert.equal(out.answer.steps.length, 2);
  // the director is never sent to a supervisor, even if the client says not cleared
  const sup = '{"summary":"s","steps":[{"text":"a"}],"confidence":"medium","needs_supervisor":true}';
  out = await handleAsk({ question: 'q', cleared: false, role: 'director' }, { apiKey: 'k', fetchImpl: fake(sup) });
  assert.equal(out.answer.needs_supervisor, false);
  assert.ok(fake.last.messages[0].content[0].text.includes('ROLE: director') && fake.last.messages[0].content[0].text.includes('CLEARED: true'));
  out = await handleAsk({ question: 'q', cleared: false }, { apiKey: 'k', fetchImpl: fake(sup) });
  assert.ok(fake.last.messages[0].content[0].text.includes('ROLE: member'));
  assert.equal(fake.last.max_tokens, 4096);
  // several photos: numbered, markers keep their photo, out-of-range photo numbers fall back to 1
  const multi = '{"summary":"s","steps":[{"text":"back terminal","img":2,"x":0.5,"y":0.5},{"text":"bad","img":9,"x":0.1,"y":0.1},{"text":"none"}],"more_photos":["inside the cabinet","a","b","c"],"confidence":"medium"}';
  out = await handleAsk({ question: 'q', images: ['AAAA', 'BBBB'], cleared: true }, { apiKey: 'k', fetchImpl: fake(multi) });
  const c = fake.last.messages[0].content;
  assert.deepEqual(c.map(x => x.type), ['text', 'image', 'text', 'image', 'text']);
  assert.equal(c[2].text, 'Photo 2:'); assert.ok(c[4].text.includes('PHOTOS: 2'));
  assert.equal(out.answer.steps[0].img, 2); assert.equal(out.answer.steps[1].img, 1); assert.equal(out.answer.steps[2].img, undefined);
  assert.equal(out.answer.more_photos.length, 3);
  out = await handleAsk({ question: 'q', images: ['A', 'B', 'C', 'D', 'E', 'F'] }, { apiKey: 'k', fetchImpl: fake(multi) }); assert.equal(out.status, 413);
  out = await handleAsk({ question: 'q', image: 'AAAA' }, { apiKey: 'k', fetchImpl: fake(good) });
  assert.equal(fake.last.messages[0].content[0].type, 'image', 'old single-photo clients still work');
  console.log('relay logic: all checks passed');
  // experiment writer
  const { handleExperiment } = require('./ask');
  const expReply = '{"tools":"S7-1500, KTP700","skills":"Ladder logic","steps":"1) Isolate\\n2) Wire","outcomes":"Lights cycle","value":"Traffic control","level":"zz","notes":"check model"}';
  out = await handleExperiment({ title: 'PLC traffic light', team: 'CNC', notes: 'timers', lang: 'ar', current: { tools: 'PLC' } }, { apiKey: 'k', fetchImpl: fake(expReply) });
  assert.equal(out.status, 200); assert.equal(out.answer.level, 'beg'); assert.ok(out.answer.steps.includes('Isolate'));
  assert.ok(fake.last.system.includes('experiment')); assert.ok(fake.last.messages[0].content.at(-1).text.includes('tools: PLC'));
  out = await handleExperiment({ title: ' ' }, { apiKey: 'k', fetchImpl: fake(expReply) }); assert.equal(out.status, 400);
  out = await handleExperiment({ title: 't' }, { apiKey: 'k', fetchImpl: fake('nope') }); assert.equal(out.status, 502);
  console.log('experiment writer ok');
  // course builder: keeps only real experiment ids
  const { handleCourse } = require('./ask');
  const cr = '{"title":"PLC basics","desc":"d","outcomes":"Program timers","sessions":[{"exp":"EXP-001","title":"Traffic light","hours":3},{"exp":"EXP-999","title":"Made up","hours":2},{"exp":null,"title":"HMI basics","hours":2}],"gaps":["HMI basics"]}';
  out = await handleCourse({ goal: '3-day PLC course', type: 'smart', hours: 21, experiments: [{ id: 'EXP-001', title: 'Traffic light', team: 'Controllers', level: 'int', skills: 'timers' }] }, { apiKey: 'k', fetchImpl: fake(cr) });
  assert.equal(out.status, 200); assert.equal(out.answer.sessions[0].exp, 'EXP-001'); assert.equal(out.answer.sessions[1].exp, null, 'invented id dropped');
  assert.ok(fake.last.messages[0].content[0].text.includes('EXP-001 | Traffic light'));
  out = await handleCourse({ goal: '' }, { apiKey: 'k', fetchImpl: fake(cr) }); assert.equal(out.status, 400);
  console.log('course builder ok');
})().catch(e => { console.error(e); process.exit(1); });
