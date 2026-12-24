'use strict';
const API = 'https://open.api.nexon.com/maplestory/v1/';
const KEY_NAME = 'equip-calc-api-key';
const $ = id => document.getElementById(id);
const SUB = { STR: 'DEX', DEX: 'STR', INT: 'LUK', LUK: 'DEX' };
const ODD_CLASSES = ['제논', '데몬어벤져'];
const ERRORS = {
  OPENAPI00003: '캐릭터를 찾을 수 없습니다.',
  OPENAPI00004: '캐릭터 이름을 확인해 주세요. 없는 캐릭터이거나 조회할 수 없는 캐릭터입니다.',
  OPENAPI00005: 'API 키가 올바르지 않습니다.',
  OPENAPI00007: '이 키의 호출 한도를 넘었습니다. 잠시 뒤나 내일 다시 시도하세요.',
  OPENAPI00009: '넥슨에서 데이터를 준비 중입니다. 잠시 뒤 다시 시도하세요.',
  OPENAPI00010: '게임 점검 중입니다.',
  OPENAPI00011: 'NEXON Open API 점검 중입니다.'
};
let current = null;

// storage can be blocked by the browser; the page must still work without it
const store = {
  get() { try { return localStorage.getItem(KEY_NAME) || ''; } catch { return ''; } },
  set(v) { try { localStorage.setItem(KEY_NAME, v); } catch { /* not saved */ } },
  clear() { try { localStorage.removeItem(KEY_NAME); } catch { /* nothing saved */ } }
};

async function call(endpoint, params, key) {
  let res;
  try {
    res = await fetch(API + endpoint + '?' + new URLSearchParams(params), { headers: { 'x-nxopen-api-key': key }, credentials: 'omit' });
  } catch {
    throw new Error('넥슨 API에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    const code = data?.error?.name;
    throw new Error(ERRORS[code] || `조회하지 못했습니다. (${code || 'HTTP ' + res.status})`);
  }
  return data;
}

function readStats(stat, cls) {
  const raw = Object.fromEntries((stat.final_stat || []).map(s => [s.stat_name, s.stat_value]));
  const num = name => Number(raw[name]) || 0;
  const mainName = Object.keys(SUB).reduce((a, b) => (num(b) > num(a) ? b : a));
  const atkName = mainName === 'INT' ? '마력' : '공격력';
  return {
    raw, mainName, atkName, odd: ODD_CLASSES.includes(cls),
    main: num(mainName), sub: num(SUB[mainName]), atk: num(atkName),
    dmg: num('데미지') + num('보스 몬스터 데미지'), crit: num('크리티컬 데미지'), ied: num('방어율 무시')
  };
}

// Relative damage after / before. Returns null when the current state deals no damage to this defense.
function ratio(s, d) {
  const defFactor = left => Math.max(0, 1 - (d.def / 100) * left);
  const leftNow = 1 - s.ied / 100;
  const leftNew = Math.min(1, d.ied >= 0 ? leftNow * (1 - d.ied / 100) : leftNow / (1 + d.ied / 100));
  const before = defFactor(leftNow);
  if (!before) return null;
  const stat = s.odd ? 1 : (4 * (s.main + d.main) + s.sub) / (4 * s.main + s.sub);
  return stat * ((s.atk + d.atk) / s.atk) * ((100 + s.dmg + d.dmg) / (100 + s.dmg)) *
    ((135 + s.crit + d.crit) / (135 + s.crit)) * (defFactor(leftNew) / before);
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function image(node, url) {
  if (typeof url === 'string' && url.startsWith('https://open.api.nexon.com/')) node.src = url;
  else node.removeAttribute('src');
}

function render(basic, stat, equipment) {
  const s = current = readStats(stat, basic.character_class);
  $('who').textContent = basic.character_name;
  $('sub').textContent = `${basic.world_name} · ${basic.character_class} · Lv.${basic.character_level}`;
  image($('face'), basic.character_image);

  const rows = [['전투력', ''], [s.mainName, ''], [s.atkName, ''], ['데미지', '%'], ['보스 몬스터 데미지', '%'],
    ['최종 데미지', '%'], ['크리티컬 확률', '%'], ['크리티컬 데미지', '%'], ['방어율 무시', '%']];
  if (basic.character_class === '데몬어벤져') rows[1] = ['HP', ''];
  $('stats').replaceChildren(...rows.map(([name, unit]) => {
    const box = el('div');
    const v = s.raw[name];
    box.append(el('dt', name), el('dd', v == null ? '-' : Number(v).toLocaleString('ko-KR') + unit));
    return box;
  }));

  $('mainLabel').textContent = s.odd ? '최종 주스탯 (이 직업은 미지원)' : `최종 ${s.mainName}`;
  $('atkLabel').textContent = `최종 ${s.atkName}`;
  $('calc').reset();
  $('calc').elements.main.disabled = s.odd;

  $('items').replaceChildren(...(equipment.item_equipment || []).map(item => {
    const li = el('li'), img = el('img'), box = el('div');
    img.alt = ''; img.loading = 'lazy'; image(img, item.item_icon);
    const star = Number(item.starforce) ? ` ★${item.starforce}` : '';
    box.append(el('p', `${item.item_name}${star}`, 'item-name'), el('p', item.item_equipment_slot));
    for (const [label, prefix] of [['잠재', 'potential_option_'], ['에디', 'additional_potential_option_']]) {
      const lines = [1, 2, 3].map(i => item[prefix + i]).filter(Boolean);
      if (lines.length) box.append(el('p', `${label}: ${lines.join(' / ')}`));
    }
    li.append(img, box);
    return li;
  }));
  $('result').hidden = false;
  update();
}

function update() {
  if (!current) return;
  const f = $('calc').elements, d = {};
  for (const name of ['main', 'atk', 'dmg', 'crit', 'ied', 'def']) d[name] = Number(f[name].value) || 0;
  const out = $('out');
  out.className = '';
  if (Math.abs(d.ied) > 99 || d.def < 0) { out.textContent = '방어율 무시는 -99~99, 보스 방어율은 0 이상으로 넣어 주세요.'; return; }
  const r = ratio(current, d);
  if (r === null) { out.textContent = '지금 방어율 무시로는 이 보스에게 데미지가 들어가지 않습니다.'; return; }
  if (!Number.isFinite(r) || r < 0) { out.textContent = '입력한 값을 확인해 주세요.'; return; }
  const pct = (r - 1) * 100;
  const zero = Math.abs(pct) < 0.005;
  out.textContent = `보스 데미지 ${zero ? '변화 없음' : (pct > 0 ? '+' : '') + pct.toFixed(2) + '%'}`;
  if (!zero) out.className = pct > 0 ? 'up' : 'down';
}

$('lookup').addEventListener('submit', async e => {
  e.preventDefault();
  const key = $('key').value.trim(), name = $('name').value.trim(), status = $('status');
  if (!key || !name) return;
  // header values must be printable ASCII, otherwise fetch throws a confusing error
  status.className = '';
  if (!/^[\x21-\x7e]+$/.test(key)) { status.className = 'error'; status.textContent = ERRORS.OPENAPI00005; return; }
  if ($('remember').checked) store.set(key); else store.clear();
  $('go').disabled = true; $('result').hidden = true; current = null;
  status.textContent = '조회 중입니다.';
  try {
    const { ocid } = await call('id', { character_name: name }, key);
    const [basic, stat, equipment] = await Promise.all(
      ['character/basic', 'character/stat', 'character/item-equipment'].map(p => call(p, { ocid }, key)));
    render(basic, stat, equipment);
    status.textContent = '';
  } catch (err) {
    status.className = 'error';
    status.textContent = err.message;
  } finally {
    $('go').disabled = false;
  }
});
$('calc').addEventListener('input', update);
$('calc').addEventListener('submit', e => e.preventDefault());
$('forget').addEventListener('click', () => {
  store.clear(); $('key').value = ''; $('remember').checked = false;
  $('status').className = ''; $('status').textContent = '저장한 키를 지웠습니다.';
});
$('key').value = store.get();
$('remember').checked = Boolean($('key').value);
