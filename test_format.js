// SPDX-License-Identifier: GPL-3.0-or-later
// Run with: gjs -m test_format.js
import Gio from 'gi://Gio';

import {
    cooldownText, displayLimit, groupColor, isExpired, isLow, isSlotVisible, isStale, lowestPercent,
    meterDescription, migrateLowQuotaMarks, migrateRefreshInterval, modelGroup, moveProvider, nextPairScope,
    orderProviders, panelSlots, pickLowest, providerPolicy, providerView, resetText, selectLimit, selectLimits,
    selectPanelLimits, shortGroupTag, slotLimits, slotSizes, splitDashArcs, splitFillSpan, splitHalfArcs,
    splitRingLayout, updatedAgo, visibleWindows, windowKinds, windowTag, withProviderView,
} from './format.js';
import {providers} from './providers.js';

function equal(actual, expected, message) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function near(actual, expected, message, epsilon = 1e-9) {
    if (!Number.isFinite(actual) || Math.abs(actual - expected) > epsilon)
        throw new Error(`${message}: expected ${expected}, got ${actual}`);
}

function check(condition, message) {
    if (!condition)
        throw new Error(message);
}

equal(slotSizes(22, 14, true, true), {dial: 22, logo: 14}, 'default sizes');
equal(slotSizes(16, 28, true, true), {dial: 16, logo: 10}, 'ring caps the logo');
equal(slotSizes(22, 28, false, true), {dial: 28, logo: 28}, 'logo-only slot is square and uncapped');
equal(slotSizes(28, 8, true, false), {dial: 28, logo: 0}, 'ring-only keeps the ring size');
equal(slotSizes(99, 1, true, true), {dial: 28, logo: 8}, 'sizes are clamped');
equal(slotSizes(16, 28, true, true, true), {dial: 16, logo: 8}, 'minimum split-ring logo cap');
equal(slotSizes(22, 14, true, true, true), {dial: 22, logo: 14}, 'default split-ring sizes');
equal(slotSizes(28, 28, true, true, true), {dial: 28, logo: 20}, 'maximum split-ring logo cap');
equal([18, 24].map(size => slotSizes(size, 28, true, true, true).logo), [10, 16], 'split-ring logo caps');
equal(slotSizes(22, 28, false, true, true), {dial: 28, logo: 28}, 'split cap needs a ring');

const now = Date.parse('2030-06-10T12:00:00Z');
const limit = (label, percent, reset = null, amount = null) => ({label, percent, reset, amount});

const limits = [
    limit('Expired', 1, '2030-06-10T11:00:00Z'),
    limit('Chat', null),
    limit('5-hour window', 60),
    limit('Weekly window', 0),
];
equal(selectLimit(limits, 'first', now).label, 'Chat', 'first active window');
equal(selectLimit(limits, 'lowest', now).label, 'Weekly window', 'lowest ignores expired and unlimited');
equal(selectLimit([limit('Chat', null)], 'lowest', now).label, 'Chat', 'unlimited fallback');
equal(selectLimit([], 'lowest', now), null, 'no limits');

equal(windowTag('claude', limit('5-hour window', 1)), '5h', 'five hour tag');
equal(windowTag('agy', limit('Weekly models — Five Hour Limit', 1)), '5h', 'tag uses the window, not the group');
equal(modelGroup('agy', limit('Gemini Models — Weekly Limit', 1)), 'Gemini', 'model group name');
equal(windowTag('openrouter', limit("This month's API usage", null)), 'mo', 'month tag');
equal(windowTag('cursor', limit('On-demand spend this cycle', null)), null, 'no invented window');

equal(displayLimit(limit('Spend', null, null, '$2.00 spent')), '$2.00 spent', 'spend keeps units');
equal(displayLimit(limit('Budget', 0, null, '$0.00 left')), '0%', 'zero budget is a percentage');
equal(displayLimit(limit('Chat', null)), 'Unlimited', 'unlimited');
equal(isLow(limit('a', 0), 20), true, 'zero is low');
equal(isLow(limit('a', null), 20), false, 'unknown is not low');

equal([...pickLowest([
    {id: 'a', percent: null}, {id: 'b', percent: 50}, {id: 'c', percent: 0},
], 2)], ['c', 'b'], 'known percentages rank before unknown');
equal([...pickLowest([
    {id: 'a'}, {id: 'b'}, {id: 'c'},
], 2)], ['a', 'b'], 'stable order for unknown values');

equal(isExpired(limit('a', 1, '2030-06-10T12:00:00Z'), now), true, 'expired at reset');
equal(resetText('2030-06-10T14:05:00Z', {countdown: true, clock: false}, now), 'Resets in 2 h 5 min', 'countdown');
equal(resetText('2030-06-12', {countdown: true, clock: false}, now), null, 'date has no countdown');
equal(resetText('2030-06-10T14:00:00Z', {countdown: false, clock: false}, now), null, 'reset hidden');
equal(resetText(null, {countdown: true, clock: true}, now), null, 'no invented reset');

equal(updatedAgo(now - 5 * 60_000, now), 'Updated 5 min ago', 'relative age');
equal(isStale(now - 20_000, 10, now), false, 'two intervals is not yet stale');
equal(isStale(now - 21_000, 10, now), true, 'stale after two intervals');
equal(isStale(null, 10, now), false, 'never read is not stale');
const values = new Map([['refresh-minutes', 7]]);
const settings = {
    get_user_value: key => values.has(key) ? {unpack: () => values.get(key)} : null,
    set_int: (key, value) => Boolean(values.set(key, value)),
    reset: key => values.delete(key),
};
migrateRefreshInterval(settings);
equal(values.get('refresh-seconds'), 420, 'legacy interval is converted to seconds');
equal(values.has('refresh-minutes'), false, 'legacy value is migrated once');
equal(cooldownText(44.2), '45 s', 'cooldown seconds');
equal(cooldownText(900), '15 min', 'cooldown minutes');

const every = new Set(windowKinds);
const five = limit('5-hour window', 60);
const week = limit('Weekly window', 30);
const chat = limit('Chat', 5);
const select = (windows, policy, fallback = 'lowest', kinds = every, provider = 'claude') =>
    selectLimits(provider, windows, {policy, fallback, kinds}, now);
const picked = (...args) => select(...args).limits.map(item => item.label);

const all = [week, chat, five];
equal(picked(all, 'lowest'), ['Chat'], 'lowest view');
equal(picked(all, 'first'), ['Weekly window'], 'first view');
equal(picked(all, 'five-hour'), ['5-hour window'], 'five-hour view');
equal(picked(all, 'weekly'), ['Weekly window'], 'weekly view');
equal(picked(all, 'both'), ['5-hour window', 'Weekly window'], 'both keeps a fixed order');
equal(picked([week, chat], 'both'), ['Weekly window'], 'one of both is enough, without fallback');
equal(picked([limit('5-hour window', 1, '2030-06-10T11:00:00Z'), week], 'five-hour'), ['Weekly window'],
    'expired window falls back');
equal(picked([chat, limit('Completions', 2)], 'weekly', 'lowest'), ['Completions'], 'lowest fallback');
equal(picked([chat, limit('Completions', 2)], 'weekly', 'first'), ['Chat'], 'first fallback');
equal(select([chat], 'weekly', 'none'), {limits: [], hidden: false}, 'no fallback is missing data');
equal(select([], 'both'), {limits: [], hidden: false}, 'no windows');
equal(picked(all, 'weekly', 'lowest', new Set(['five-hour'])), ['5-hour window'],
    'fallback cannot restore a hidden kind');
equal(picked(all, 'both', 'lowest', new Set(['weekly', 'other'])), ['Weekly window'], 'hidden half of both');
equal(select([week], 'lowest', 'lowest', new Set(['five-hour'])), {limits: [], hidden: true},
    'every reported window is hidden');
equal(select([week], 'lowest', 'lowest', new Set()).hidden, true, 'every kind is hidden');
equal(visibleWindows('openrouter', [limit("This month's API usage", null)], new Set(['other'])).limits.length, 1,
    'monthly spending is an other window');

const groups = [
    limit('Gemini Models — Five Hour Limit', 10), limit('Gemini Models — Weekly Limit', 90),
    limit('Claude Models — Five Hour Limit', 80), limit('Claude Models — Weekly Limit', 20),
];
const pair = select(groups, 'both', 'lowest', every, 'agy');
equal(pair.limits.map(item => [modelGroup('agy', item), item.percent]),
    [['Gemini', 10], ['Gemini', 90], ['Claude', 80], ['Claude', 20]],
    'agy both selects 5-hour and weekly per model group');
const agyFiveHour = select([
    limit('Claude and GPT models — Five Hour Limit', 0),
    limit('Claude and GPT models — Weekly Limit', 50),
    limit('Gemini Models — Five Hour Limit', 96),
    limit('Gemini Models — Weekly Limit', 98),
], 'five-hour', 'lowest', every, 'agy');
equal(agyFiveHour.limits.map(item => [modelGroup('agy', item), item.percent]),
    [['Gemini', 96], ['Claude and GPT', 0]],
    'agy shows one slot per model group with Gemini first');
equal([shortGroupTag('Gemini'), shortGroupTag('Claude and GPT'), shortGroupTag('Gemini Pro')],
    ['Gem', 'C+G', 'Gem Pro'], 'short group tags');
equal(groupColor({id: 'agy', color: [1, 2, 3]}, limit('Claude and GPT models — Five Hour Limit', 0)),
    [0.96, 0.56, 0.39], 'third-party group gets distinct accent color');
equal(lowestPercent(select([five, week], 'both').limits), 30, 'rank uses the second slot');
equal(lowestPercent([limit('Chat', null)]), null, 'unknown rank');

const display = {
    showNames: true, logos: true, rings: true, values: true, spend: true, compactSpend: false,
    windowTags: true, fiveHourTag: true, weeklyTag: true, modelGroup: true,
    lowIndicator: true, lowThreshold: 20,
};
const draw = (selection, changes = {}, state = {}, provider = 'agy') => panelSlots(provider, selection,
    {...display, ...changes}, {name: 'AGY', showName: true, stale: false, ...state});
const crossGroup = {limits: [groups[0], groups[3]], hidden: false};
equal(draw(crossGroup).map(slot => [slot.name, slot.groupTag, slot.text, slot.logo]),
    [['AGY', 'Gem', '10% 5h', true], [null, 'Claude', '20% wk', false]], 'name, group tag, and logo layout');
equal(draw(crossGroup, {windowTags: false}).map(slot => [slot.name, slot.groupTag, slot.text]),
    [['AGY', 'Gem', '10%'], [null, 'Claude', '20%']], 'tag master keeps multi-group tags when values shown');
equal(draw(crossGroup, {fiveHourTag: false, modelGroup: false}).map(slot => [slot.groupTag, slot.text]),
    [['Gem', '10%'], ['Claude', '20% wk']], 'individual tags');
equal(draw(agyFiveHour, {modelGroup: false, fiveHourTag: false}, {showName: false}).map(
    slot => [slot.groupTag, slot.text, slot.exhausted]),
[['Gem', '96%', false], ['C+G', '0%', true]], 'agy renders both Gemini and Claude/GPT groups cleanly');
equal(draw(crossGroup, {values: false, windowTags: false}, {showName: false, stale: true}).map(slot => slot.text),
    ['~!', '~!'], 'warnings remain without values');
const zero = {limits: [limit('5-hour window', 0)], hidden: false};
const zeroSlot = draw(zero, {}, {showName: false}, 'claude')[0];
equal([zeroSlot.low, zeroSlot.exhausted, zeroSlot.text.includes('!')], [true, true, false],
    'zero percent sets exhausted and low without exclamation');
equal(draw(crossGroup, {}, {showName: false})[0].exhausted, false, 'ten percent is low but not exhausted');
const unmarked = draw(zero, {lowIndicator: false}, {showName: false}, 'claude')[0];
equal([unmarked.low, unmarked.exhausted], [false, false], 'lowIndicator off clears low and exhausted');

const bare = {logos: false, rings: false, values: false, spend: false, windowTags: false, lowIndicator: false};
equal(draw(crossGroup, {...bare, showNames: false}, {showName: false}).some(isSlotVisible), false, 'everything off');
equal(draw(crossGroup, bare, {showName: false})[0].name, 'AGY', 'a name-only meter survives crowding');
const spending = {limits: [limit('Spend', null, null, '$2.00 spent')], hidden: false};
const monthly = {limits: [limit('This month', 42)], hidden: false};
equal(draw(monthly, {monthlyTag: false})[0].text, '42%', 'monthly tag is optional');
equal(draw(spending, {compactSpend: true, logos: false})[0],
    {limit: spending.limits[0], low: false, exhausted: false, name: 'AGY', groupTag: null, text: '$2.00 spent', ring: false, logo: false},
    'compact spend without a logo');
equal([draw(spending, {spend: false})[0].name, draw(spending, {spend: false})[0].text], ['AGY', ''], 'spend hidden');
equal([draw({limits: [], hidden: false})[0].name, draw({limits: [], hidden: false})[0].text], ['AGY', '—'], 'missing data');
equal([draw({limits: [], hidden: true})[0].name, draw({limits: [], hidden: true})[0].text, draw({limits: [], hidden: true})[0].ring],
    ['AGY', '', false], 'hidden windows draw no value or ring');
equal(meterDescription('Claude', 'claude', select([week, five], 'both'), display),
    'Claude, 5-hour window, 60% left, Weekly window, 30% left', 'screen readers get both names');

// Per-provider quota views.
const overrides = {claude: 'weekly', codex: 'inherit', agy: 'bogus', cursor: 7, copilot: '', toString: 'both'};
equal(providerView(overrides, 'claude'), 'weekly', 'valid override');
equal(['codex', 'agy', 'cursor', 'copilot', 'openrouter'].map(id => providerView(overrides, id)),
    Array(5).fill('inherit'), 'inherit, invalid, non-string, empty, and missing all inherit');
equal(providerView(overrides, 'hasOwnProperty'), 'inherit', 'inherited object keys are not overrides');
equal(providerView(overrides, 'toString'), 'both', 'an own key with a provider-like name works');
equal([null, undefined, 'weekly', ['weekly'], 3].map(value => providerView(value, 'claude')),
    Array(5).fill('inherit'), 'a malformed overrides value inherits');
equal(providerPolicy(overrides, 'claude', 'lowest'), 'weekly', 'override wins');
equal(providerPolicy(overrides, 'agy', 'both'), 'both', 'invalid override uses the global view');
equal(providerPolicy({}, 'claude', 'first'), 'first', 'default overrides inherit');

const viewFor = (id, kinds = every, fallback = 'lowest', windows = all, stored = overrides, global = 'lowest') =>
    select(windows, providerPolicy(stored, id, global), fallback, kinds, id);
equal(viewFor('claude').limits.map(item => item.label), ['Weekly window'], 'override picks its window');
equal(viewFor('codex').limits.map(item => item.label), ['Chat'], 'inheriting uses the global view');
equal(viewFor('claude', new Set(['five-hour'])).limits.map(item => item.label), ['5-hour window'],
    'a hidden window falls back to what is allowed');
equal(viewFor('claude', new Set(['five-hour']), 'none'), {limits: [], hidden: false},
    'a hidden window with no fallback shows nothing');
equal(viewFor('claude', new Set(['other'])).limits.map(item => item.label), ['Chat'],
    'fallback never restores a hidden kind for an override');
equal(viewFor('claude', new Set()).hidden, true, 'every kind hidden still reports hidden');
equal(viewFor('claude', every, 'lowest', [chat, limit('Completions', 2)]).limits.map(item => item.label),
    ['Completions'], 'override finding nothing uses the global fallback');

equal(withProviderView({claude: 'weekly'}, 'codex', 'both'), {claude: 'weekly', codex: 'both'}, 'add an override');
equal(withProviderView({claude: 'weekly', codex: 'both'}, 'claude', 'inherit'), {codex: 'both'},
    'inherit removes only its entry');
equal(withProviderView({claude: 'weekly'}, 'claude', 'bogus'), {}, 'an invalid choice is never stored');
equal(withProviderView({future: 'whatever', claude: 3}, 'codex', 'first'), {future: 'whatever', codex: 'first'},
    'unknown providers stay and non-strings drop');
equal(withProviderView(null, 'claude', 'both'), {claude: 'both'}, 'no stored overrides');
equal(Object.keys(withProviderView({}, '__proto__', 'both')), ['__proto__'], 'odd ids stay plain data');

// Provider order.
const ids = ['claude', 'codex', 'agy', 'copilot'];
equal(orderProviders(ids, []), ids, 'no stored order keeps the default order');
equal(orderProviders(ids, ['agy', 'claude']), ['agy', 'claude', 'codex', 'copilot'], 'partial order');
equal(orderProviders(ids, ['copilot', 'ghost', 'copilot', 'codex', 7, null]), ['copilot', 'codex', 'claude', 'agy'],
    'unknown, duplicate, and malformed entries are skipped');
equal(orderProviders(ids, ['future', 'agy']), ['agy', 'claude', 'codex', 'copilot'], 'future ids are ignored');
equal(orderProviders(ids, null), ids, 'a malformed stored order keeps the default order');
equal(orderProviders(['a', 'a', 'b'], ['b']), ['b', 'a'], 'duplicate present ids appear once');
equal(moveProvider(ids, [], 'codex', -1), ['codex', 'claude', 'agy', 'copilot'], 'move up from the default order');
equal(moveProvider(ids, ['agy'], 'claude', 1), ['agy', 'codex', 'claude', 'copilot'], 'move down in a partial order');
equal(moveProvider(ids, [], 'claude', -1), null, 'the first provider cannot move up');
equal(moveProvider(ids, [], 'copilot', 1), null, 'the last provider cannot move down');
equal(moveProvider(ids, [], 'ghost', 1), null, 'an absent provider cannot move');
equal(moveProvider(ids, ['future', 'copilot', 'future'], 'copilot', 1), ['claude', 'copilot', 'codex', 'agy', 'future'],
    'a future id is kept once');
equal(moveProvider(ids, ['future', 'claude'], 'claude', 1), ['codex', 'claude', 'agy', 'copilot', 'future'],
    'a future id survives a move');
equal([...pickLowest(orderProviders(ids, ['copilot', 'agy']).map(id => ({id, percent: 10})), 2)],
    ['copilot', 'agy'], 'a tie keeps the preferred order');

// Low quota mark migration.
function markStore(initial) {
    const user = new Map(Object.entries(initial));
    const defaults = {'low-quota-migrated': false};
    return {
        user,
        get_boolean: key => user.get(key) ?? defaults[key] ?? true,
        get_user_value: key => user.has(key) ? {unpack: () => user.get(key)} : null,
        set_boolean: (key, value) => Boolean(user.set(key, value)),
        reset: key => user.delete(key),
    };
}
let marks = markStore({'low-quota-indicator': false});
migrateLowQuotaMarks(marks);
equal([marks.user.get('menu-low-quota-indicator'), marks.user.get('low-quota-migrated')], [false, true],
    'an explicitly disabled warning is kept in the dropdown');
marks.reset('menu-low-quota-indicator');
migrateLowQuotaMarks(marks);
equal(marks.user.has('menu-low-quota-indicator'), false, 'resetting the dropdown switch is never migrated again');
marks = markStore({});
migrateLowQuotaMarks(marks);
equal([marks.user.has('menu-low-quota-indicator'), marks.user.get('low-quota-migrated')], [false, true],
    'default users change nothing');
marks = markStore({'low-quota-indicator': true});
migrateLowQuotaMarks(marks);
equal(marks.user.has('menu-low-quota-indicator'), false, 'an explicit on is not a disabled warning');
marks = markStore({'low-quota-indicator': false, 'menu-low-quota-indicator': true});
migrateLowQuotaMarks(marks);
equal(marks.user.get('menu-low-quota-indicator'), true, 'a dropdown choice already made is respected');
marks = markStore({'low-quota-indicator': false});
marks.set_boolean = key => key !== 'menu-low-quota-indicator';
migrateLowQuotaMarks(marks);
equal(marks.user.has('low-quota-migrated'), false, 'a failed write is retried next time');

// Split ring geometry at every supported size.
const degrees = radians => radians * 180 / Math.PI;
for (let size = 16; size <= 28; size++) {
    const layout = splitRingLayout(size);
    check([layout.radius, layout.innerRadius, layout.gapAngle, layout.span, layout.length, layout.upper.start,
        layout.upper.end, layout.lower.start, layout.lower.end].every(Number.isFinite), `finite geometry at ${size}px`);
    near(2 * layout.innerRadius * Math.sin(layout.gapAngle), 4, `midline gap at ${size}px`);
    near(layout.upper.end - layout.upper.start, layout.span, `upper span at ${size}px`);
    near(layout.lower.end - layout.lower.start, layout.span, `lower span at ${size}px`);
    near(layout.length, layout.radius * layout.span, `both halves have the same length at ${size}px`);
    near(layout.upper.start + splitFillSpan(layout, 50), 3 * Math.PI / 2, `upper midpoint at ${size}px`);
    near(layout.lower.start + splitFillSpan(layout, 50), Math.PI / 2, `lower midpoint at ${size}px`);
    check(Math.PI < layout.upper.start && layout.upper.end < 2 * Math.PI, `upper half stays above at ${size}px`);
    check(layout.lower.start > 0 && layout.lower.end < Math.PI, `lower half stays below at ${size}px`);
    check(layout.radius + 2.4 / 2 <= size / 2, `warning stroke fits the allocation at ${size}px`);
    let previous = 0;
    for (let percent = 0; percent <= 100; percent += 0.25) {
        const sweep = splitFillSpan(layout, percent);
        check(previous <= sweep && sweep <= layout.span, `fill never shrinks as quota grows at ${size}px, ${percent}%`);
        previous = sweep;
    }
}
for (const [size, gap, usable, length] of [[16, 22.17, 135.66, 15.39], [22, 13.94, 152.11, 25.22],
    [28, 10.19, 159.61, 34.82]]) {
    const layout = splitRingLayout(size);
    near(degrees(layout.gapAngle), gap, `gap angle at ${size}px`, 0.006);
    near(degrees(layout.span), usable, `usable angle at ${size}px`, 0.006);
    near(layout.length, length, `arc length at ${size}px`, 0.006);
}
equal([NaN, Infinity, 0, -4, 6, 9.4].map(size => splitRingLayout(size)), Array(6).fill(null),
    'collapsed allocations draw nothing');
const smallest = splitRingLayout(9.5);
check(smallest !== null, 'the smallest open gap still draws');
for (const position of ['upper', 'lower']) {
    const bounds = smallest[position];
    for (const part of [
        {state: 'numeric', limit: limit('Window', 50), low: false, exhausted: false},
        {state: 'numeric', limit: limit('Window', 0), low: true, exhausted: true},
        {state: 'expired', limit: null, low: false, exhausted: false},
        {state: 'missing', limit: null, low: false, exhausted: false},
        {state: 'unlimited', limit: limit('Window', null), low: false, exhausted: false},
    ]) {
        const arcs = splitHalfArcs(smallest, position, part, true);
        check(arcs.every(arc => bounds.start <= arc.start && arc.start < arc.end && arc.end <= bounds.end),
            `smallest layout ${position} ${part.state} stays inside its half`);
    }
}

for (const size of [16, 22, 28]) {
    const layout = splitRingLayout(size);
    equal([-1, 0, NaN].map(percent => splitFillSpan(layout, percent)), [0, 0, 0], `no fill without quota at ${size}px`);
    for (const percent of [0.01, 1, 5])
        near(splitFillSpan(layout, percent) * layout.radius, 2, `${percent}% fills the 2px minimum at ${size}px`);
    near(splitFillSpan(layout, 50), layout.span / 2, `50% fills half at ${size}px`);
    check(splitFillSpan(layout, 99.9) < layout.span, `99.9% is not full at ${size}px`);
    near(splitFillSpan(layout, 100), layout.span, `100% is full at ${size}px`);
    near(splitFillSpan(layout, 120), layout.span, `more than 100% is clamped at ${size}px`);
}

// Split ring drawing instructions.
const ring = splitRingLayout(22);
const half = (state, percent = null, flags = {}) => ({
    state,
    limit: state === 'numeric' || state === 'unlimited' ? limit('Window', percent) : null,
    low: false,
    exhausted: false,
    ...flags,
});
const shape = arcs => arcs.map(arc => [arc.role, arc.width, arc.alpha]);
equal(shape(splitHalfArcs(ring, 'upper', half('numeric', 60), true)), [['track', 1.6, 0.6], ['accent', 1.6, 1]],
    'normal upper half');
equal(shape(splitHalfArcs(ring, 'lower', half('numeric', 60), true)), [['track', 1.6, 0.5], ['accent', 1.6, 0.82]],
    'normal lower half is slightly dimmer');
equal(shape(splitHalfArcs(ring, 'lower', half('numeric', 12, {low: true}), true)),
    [['track', 1.6, 0.5], ['low', 2.4, 1]], 'a low half is orange and thicker');
const stops = splitHalfArcs(ring, 'upper', half('numeric', 0, {low: true, exhausted: true}), true);
equal(shape(stops), [['track', 1.6, 0.6], ['exhausted', 2.4, 1], ['exhausted', 2.4, 1]],
    'an exhausted half has two red end stops and no fill');
near(stops[1].start, ring.upper.start, 'first stop at the start of the half');
near(stops[2].end, ring.upper.end, 'second stop at the end of the half');
near((stops[1].end - stops[1].start) * ring.radius, 2, 'end stops are 2px long');
equal(shape(splitHalfArcs(ring, 'upper', half('numeric', 0), true)),
    [['track', 1.6, 0.6], ['zero', 2.4, 0.95], ['zero', 2.4, 0.95]], 'zero without warnings keeps neutral end stops');
for (const state of ['expired', 'missing']) {
    for (const [position, middle] of [['upper', 3 * Math.PI / 2], ['lower', Math.PI / 2]]) {
        const arcs = splitHalfArcs(ring, position, half(state), true);
        equal(shape(arcs), [['waiting', 1.6, 0.65]], `${state} ${position} half is one floating dash`);
        near((arcs[0].start + arcs[0].end) / 2, middle, `${state} ${position} dash is centered`);
        near((arcs[0].end - arcs[0].start) * ring.radius, 4, `${state} ${position} dash is 4px long`);
    }
}
const unlimitedArcs = splitHalfArcs(ring, 'upper', half('unlimited'), true);
equal(shape(unlimitedArcs), Array(4).fill(['accent', 1.6, 1]), 'an unlimited half is four dashes without a track');
equal(unlimitedArcs.map(({start, end}) => ({start, end})), splitDashArcs(ring.upper), 'unlimited dash positions');
const solid = splitHalfArcs(ring, 'lower', half('unlimited'), false);
equal([shape(solid), solid[0].start, solid[0].end], [[['accent', 1.6, 0.82]], ring.lower.start, ring.lower.end],
    'an undashed unlimited half is solid');
for (const position of ['upper', 'lower']) {
    const bounds = ring[position];
    const dashes = splitDashArcs(bounds);
    equal(dashes.length, 4, `${position} dash count`);
    const length = dashes[0].end - dashes[0].start;
    const spacing = dashes[1].start - dashes[0].end;
    for (const [index, dash] of dashes.entries()) {
        check(bounds.start < dash.start && dash.start < dash.end && dash.end < bounds.end,
            `${position} dash ${index} stays inside its half`);
        near(dash.end - dash.start, length, `${position} dash ${index} length`);
        if (index) {
            check(dash.start > dashes[index - 1].end, `${position} dash ${index} does not overlap`);
            near(dash.start - dashes[index - 1].end, spacing, `${position} dash ${index} spacing`);
        }
    }
    near(dashes[0].start - bounds.start, bounds.end - dashes[3].end, `${position} dashes are inset equally`);
}

// Split ring pairing and selection.
const past = '2030-06-10T11:00:00Z';
const fiveExpired = limit('5-hour window', 40, past);
const weekExpired = limit('Weekly window', 70, past);
const panelSelect = (windows, {provider = 'claude', policy = 'both', fallback = 'lowest', kinds = every, rings = true,
    scope = nextPairScope(provider, windows)} = {}) =>
    selectPanelLimits(provider, windows, {policy, fallback, kinds, rings, pairScope: scope}, now);
const halves = selection => selection.split
    ? [selection.split.upper, selection.split.lower].map(item => [item.state, item.limit?.percent ?? null])
    : null;

equal(halves(panelSelect([five, week])), [['numeric', 60], ['numeric', 30]], 'both windows share one split ring');
equal(halves(panelSelect([limit('Weekly window', 70), limit('5-hour window', 15)], {provider: 'codex'})),
    [['numeric', 15], ['numeric', 70]], 'reversed windows bind by kind');
equal(halves(panelSelect([limit('5-hour window', 40), limit('5-hour window', 12), week])),
    [['numeric', 12], ['numeric', 30]], 'lowest of duplicate 5-hour windows');
equal(halves(panelSelect([five, limit('Weekly window', 70), limit('Weekly window', 33)])),
    [['numeric', 60], ['numeric', 33]], 'lowest of duplicate weekly windows');
equal(nextPairScope('claude', [week]), null, 'one window without a previous pair is not a pair');
equal(panelSelect([week]), {limits: [week], hidden: false}, 'a weekly-only first report keeps the single ring');
const fiveWaiting = panelSelect([fiveExpired, limit('Weekly window', 64)]);
equal(halves(fiveWaiting), [['expired', null], ['numeric', 64]], 'an expired 5-hour window keeps its half');
equal(panelSelect([fiveExpired, weekExpired]), {limits: [], hidden: false, split: {group: null,
    upper: {kind: 'five-hour', state: 'expired', limit: null},
    lower: {kind: 'weekly', state: 'expired', limit: null}}}, 'both expired windows wait in place');
equal(panelSelect([fiveExpired, weekExpired, chat]), {limits: [chat], hidden: false},
    'an active fallback replaces an expired pair');
equal(halves(panelSelect([fiveExpired, weekExpired, chat], {fallback: 'none'})), [['expired', null], ['expired', null]],
    'without a fallback an expired pair keeps waiting');

const complete = nextPairScope('claude', [five, week]);
equal(complete, {group: null, complete: true}, 'a report with both windows starts a pair');
equal(nextPairScope('claude', [fiveExpired, weekExpired]), complete, 'expired windows still start a pair');
const partial = nextPairScope('claude', [limit('Weekly window', 63)], complete);
equal(partial, {group: null, complete: false}, 'one partial report keeps the pair');
equal(halves(panelSelect([limit('Weekly window', 63)], {scope: partial})), [['missing', null], ['numeric', 63]],
    'a missing window keeps its half');
equal(nextPairScope('claude', [limit('Weekly window', 63)], partial), null, 'a second partial report ends the pair');
equal(nextPairScope('claude', [limit('5-hour window', 100), limit('Weekly window', 63)], partial), complete,
    'a complete report restores the pair');
equal(nextPairScope('claude', [five, week], null), complete, 'a complete report restores an ended pair');
equal(nextPairScope('claude', [], complete), null, 'an empty report ends the pair');
equal(nextPairScope('codex', [limit('Weekly window', 63), limit('15-hour window', 40)], complete), null,
    'an unrelated window ends the pair');
equal(nextPairScope('cursor', [limit('5-hour window', null, null, '$1.00 spent'), week], complete), null,
    'a spending window ends the pair');
equal(nextPairScope('cursor', [limit('5-hour window', null, null, '$1.00 spent'), week]), null, 'spending never pairs');

const kindsOf = (...names) => new Set(names);
equal(panelSelect([five, week], {kinds: kindsOf('weekly', 'other')}), {limits: [week], hidden: false},
    'a hidden 5-hour kind prevents the split');
equal(panelSelect([five, week], {kinds: kindsOf('five-hour', 'other')}), {limits: [five], hidden: false},
    'a hidden weekly kind prevents the split');
equal(panelSelect([five, week, chat], {kinds: kindsOf('other')}), {limits: [chat], hidden: false},
    'both hidden kinds keep the fallback');
equal(panelSelect([five, week], {kinds: kindsOf('other')}), {limits: [], hidden: true},
    'both hidden kinds with nothing else stay hidden');
equal(panelSelect([five, week], {rings: false}), {limits: [five, week], hidden: false}, 'rings off never splits');
equal(panelSlots('claude', panelSelect([five, week], {rings: false}), {...display, rings: false},
    {name: 'Claude', showName: false, stale: false}).map(slot => [slot.text, slot.ring]),
[['60% 5h', false], ['30% wk', false]], 'rings off keeps the text-only slots');
equal(halves(panelSelect([five, week], {policy: providerPolicy({claude: 'both'}, 'claude', 'lowest')})),
    [['numeric', 60], ['numeric', 30]], 'a provider override of both splits');
equal(panelSelect([five, week], {policy: providerPolicy({claude: 'weekly'}, 'claude', 'both')}),
    {limits: [week], hidden: false}, 'a provider override of weekly does not split');
equal(['lowest', 'first', 'five-hour', 'weekly'].map(policy => panelSelect([five, week], {policy}).split ?? null),
    [null, null, null, null], 'single-window views never split');

const codexOdd = [limit('15-hour window', 50), limit('30-day window', 80)];
equal(nextPairScope('codex', codexOdd), null, 'nonstandard Codex durations do not pair');
equal(panelSelect(codexOdd, {provider: 'codex', scope: complete}), {limits: [codexOdd[0]], hidden: false},
    'nonstandard Codex durations keep the fallback');
const copilot = [limit('Chat', null), limit('Completions', null)];
equal(panelSlots('copilot', panelSelect(copilot, {provider: 'copilot'}), display,
    {name: 'Copilot', showName: false, stale: false}).map(slot => [slot.limit.label, slot.text, slot.ring]),
[['Chat', 'Unlimited', true]], 'Copilot unlimited keeps a standard ring');
const cursor = [limit('On-demand spend this cycle', null, null, '$2.00 spent')];
equal(panelSlots('cursor', panelSelect(cursor, {provider: 'cursor'}), {...display, compactSpend: true},
    {name: 'Cursor', showName: false, stale: false}).map(slot => [slot.text, slot.ring]),
[['$2.00 spent', false]], 'Cursor spending keeps compact spending');
const budget = [limit('Spending cap', 40, null, '$4.00 left')];
equal(panelSelect(budget, {provider: 'openrouter'}), {limits: budget, hidden: false},
    'OpenRouter budgets keep a standard ring');

const multiScopes = nextPairScope('agy', groups);
equal(multiScopes, [{group: 'Gemini', complete: true}, {group: 'Claude', complete: true}],
    'several model groups each get a pair scope');
const multiSplit = panelSelect(groups, {provider: 'agy'});
equal(multiSplit.groups.map(entry => [entry.group, halves({split: entry.split})]), [
    ['Gemini', [['numeric', 10], ['numeric', 90]]],
    ['Claude', [['numeric', 80], ['numeric', 20]]],
], 'several model groups each get their own split ring');
equal(draw(multiSplit, {modelGroup: false, fiveHourTag: false}, {showName: false}).map(slot => [
    slot.logo, slot.ring, slot.groupTag, slot.split.upper.text, slot.split.lower.text,
]), [
    [true, true, 'Gem', '10%', '90% wk'],
    [false, true, 'Claude', '80%', '20% wk'],
], 'multi-group split rings keep their badges even when the model-group switch is off');
equal(draw(panelSelect(groups, {provider: 'agy', rings: false}), {rings: false}).map(
    slot => [slot.groupTag, slot.text, slot.ring]), [
    ['Gem', '10% 5h', false],
    ['Gem', '90% wk', false],
    ['Claude', '80% 5h', false],
    ['Claude', '20% wk', false],
], 'rings off keeps per-group text slots');

const agyReal = [
    limit('Claude and GPT models — Weekly Limit', 0),
    limit('Gemini Models — Weekly Limit', 76),
    limit('Gemini Models — Five Hour Limit', 90),
    limit('Claude and GPT models — Five Hour Limit', 100),
];
const agyRealSplit = panelSelect(agyReal, {provider: 'agy'});
const agyRealSlots = draw(agyRealSplit, {modelGroup: false, fiveHourTag: false}, {showName: false});
equal(agyRealSlots.map(slot => [
    slot.logo, slot.groupTag, slot.split.upper.text, slot.split.lower.text, slot.split.lower.exhausted,
]), [
    [true, 'Gem', '90%', '76% wk', false],
    [false, 'C+G', '100%', '0% wk', true],
], 'agy renders Gemini and Claude+GPT split rings in Gemini-first order');
equal(slotLimits(agyRealSlots).map(item => item.percent), [90, 76, 100, 0],
    'slotLimits keeps every active half across multi-group split rings');
equal(meterDescription('Google Antigravity', 'agy', agyRealSplit, display, 'Updated 5 min ago'),
    'Google Antigravity, Gemini Models — Five Hour Limit, model group limit, 90% left, ' +
    'Gemini Models — Weekly Limit, model group limit, 76% left, ' +
    'Claude and GPT models — Five Hour Limit, model group limit, 100% left, ' +
    'Claude and GPT models — Weekly Limit, model group limit, 0% left, Exhausted, approximate, Updated 5 min ago',
    'stale multi-group split rings are approximate once');
const allExpiredMulti = [
    limit('Gemini Models — Five Hour Limit', 10, past),
    limit('Gemini Models — Weekly Limit', 20, past),
    limit('Claude and GPT models — Five Hour Limit', 80, past),
    limit('Claude and GPT models — Weekly Limit', 90, past),
];
const allExpiredMultiSplit = panelSelect(allExpiredMulti, {provider: 'agy', fallback: 'none'});
equal(allExpiredMultiSplit.groups.map(entry => halves({split: entry.split})), [
    [['expired', null], ['expired', null]],
    [['expired', null], ['expired', null]],
], 'expired windows in both groups keep waiting halves');
equal(meterDescription('Google Antigravity', 'agy', allExpiredMultiSplit, display, 'Updated 5 min ago').includes('approximate'),
    false, 'no age when every group is waiting');
const fallbackOneGroup = panelSelect([
    limit('Gemini Models — Five Hour Limit', 10, past),
    limit('Gemini Models — Weekly Limit', 20, past),
    limit('Gemini Models — Monthly Limit', 55),
    limit('Claude and GPT models — Five Hour Limit', 80),
    limit('Claude and GPT models — Weekly Limit', 90),
], {provider: 'agy'});
equal(fallbackOneGroup.groups.map(entry => [entry.group, Boolean(entry.split), entry.limits.map(item => item.percent)]), [
    ['Gemini', false, [55]],
    ['Claude and GPT', true, [80, 90]],
], 'an other fallback replaces only its own expired group pair');
equal(panelSelect([
    limit('Gemini Models — Five Hour Limit', 30),
    limit('Gemini Models — Weekly Limit', 60),
    limit('Special models — Monthly Limit', 50),
], {provider: 'agy', kinds: kindsOf('five-hour', 'weekly'), scope: [{group: 'Gemini', complete: true}]}).split?.group,
'Gemini', 'hiding an other-only group still splits the remaining group');
equal(panelSelect(agyReal, {provider: 'agy', kinds: kindsOf('five-hour', 'other')}).split ?? null, null,
    'hiding weekly prevents multi-group split');
equal(panelSelect(agyReal, {provider: 'agy', kinds: kindsOf('five-hour', 'other')}).groups ?? null, null,
    'hiding weekly keeps standard multi-group selection');

const partialMulti = nextPairScope('agy', [
    limit('Gemini Models — Weekly Limit', 76),
    limit('Claude and GPT models — Five Hour Limit', 100),
    limit('Claude and GPT models — Weekly Limit', 0),
], multiScopes);
equal(partialMulti, [{group: 'Gemini', complete: false}, {group: 'Claude and GPT', complete: true}],
    'one model group keeps partial grace independently');
const partialMultiSplit = panelSelect([
    limit('Gemini Models — Weekly Limit', 76),
    limit('Claude and GPT models — Five Hour Limit', 100),
    limit('Claude and GPT models — Weekly Limit', 0),
], {provider: 'agy', scope: partialMulti});
equal(draw(partialMultiSplit, {modelGroup: false}, {showName: false}).map(slot => [
    slot.groupTag, slot.split.upper.text, slot.split.lower.text,
]), [
    ['Gem', '— 5h', '76% wk'],
    ['C+G', '100% 5h', '0% wk'],
], 'a missing half stays a dash in its group while the other group stays complete');
equal(meterDescription('Google Antigravity', 'agy', partialMultiSplit, display),
    'Google Antigravity, Gemini 5-hour window, quota unavailable, ' +
    'Gemini Models — Weekly Limit, model group limit, 76% left, ' +
    'Claude and GPT models — Five Hour Limit, model group limit, 100% left, ' +
    'Claude and GPT models — Weekly Limit, model group limit, 0% left, Exhausted',
    'screen readers name the waiting group when another group is present');
equal(nextPairScope('agy', [
    limit('Gemini Models — Weekly Limit', 76),
    limit('Claude and GPT models — Five Hour Limit', 100),
    limit('Claude and GPT models — Weekly Limit', 0),
], partialMulti), [{group: 'Claude and GPT', complete: true}],
    'a second partial report ends only the partial group pair');
const mixedSplit = panelSelect([
    limit('Gemini Models — Weekly Limit', 76),
    limit('Claude and GPT models — Five Hour Limit', 100),
    limit('Claude and GPT models — Weekly Limit', 0),
], {provider: 'agy', scope: [{group: 'Claude and GPT', complete: true}]});
equal(draw(mixedSplit, {modelGroup: false}, {showName: false}).map(slot => [
    Boolean(slot.split), slot.logo, slot.groupTag, slot.text ?? `${slot.split.upper.text} · ${slot.split.lower.text}`,
]), [
    [false, true, 'Gem', '76% wk'],
    [true, false, 'C+G', '100% 5h · 0% wk'],
], 'a single-window group keeps a standard ring alongside a split group');
const oneRenderedGroup = panelSelect([
    limit('Gemini Models — Weekly Limit', 76, past),
    limit('Claude and GPT models — Five Hour Limit', 100),
    limit('Claude and GPT models — Weekly Limit', 0),
], {provider: 'agy', fallback: 'none', scope: [{group: 'Claude and GPT', complete: true}]});
equal(draw(oneRenderedGroup, {modelGroup: false}, {showName: false}).map(slot => [
    Boolean(slot.split), slot.logo, slot.groupTag, slot.split.upper.text, slot.split.lower.text,
]), [
    [true, true, null, '100% 5h', '0% wk'],
], 'a silent unpaired group does not force a group badge onto the sole visible split ring');

const gemini = [limit('Gemini Models — Five Hour Limit', 30), limit('Gemini Models — Weekly Limit', 60)];
const geminiScope = nextPairScope('agy', gemini);
equal(geminiScope, {group: 'Gemini', complete: true}, 'one model group can pair');
const geminiSplit = panelSelect(gemini, {provider: 'agy'});
equal(halves(geminiSplit), [['numeric', 30], ['numeric', 60]], 'one model group splits');
equal(draw(geminiSplit).map(slot => [slot.name, slot.groupTag, slot.logo, slot.split.upper.text, slot.split.lower.text]),
    [['AGY', 'Gem', true, '30% 5h', '60% wk']], 'one model group shows its badge once');
equal(draw(geminiSplit, {modelGroup: false})[0].groupTag, null, 'the model group switch hides the split badge');
equal(nextPairScope('agy', [limit('Gemini Models — Weekly Limit', 60)], geminiScope), {group: 'Gemini', complete: false},
    'the same model group keeps the partial-report grace');
equal(nextPairScope('agy', [limit('Claude Models — Weekly Limit', 60)], geminiScope), null,
    'a different model group ends the pair');
equal(nextPairScope('agy', [limit('Gemini Models — Five Hour Limit', 30), limit('Weekly window', 60)]), null,
    'grouped and ungrouped windows never pair');

// Split ring text, warnings, and accessibility.
const splitSlots = (selection, changes = {}, state = {}) => panelSlots('claude', selection,
    {...display, ...changes}, {name: 'Claude', showName: false, stale: false, ...state});
const paired = slot => [slot.split.upper.text, slot.split.lower.text].filter(Boolean).join(' · ');
const twelve = panelSelect([limit('5-hour window', 12), limit('Weekly window', 78)]);
const [twelveSlot] = splitSlots(twelve);
equal(splitSlots(twelve).length, 1, 'a split ring is one slot');
equal([twelveSlot.logo, twelveSlot.ring, twelveSlot.name, twelveSlot.groupTag], [true, true, null, null],
    'one logo and one ring');
check(!['limit', 'text', 'low', 'exhausted'].some(key => key in twelveSlot), 'a split slot has no combined value');
equal(splitSlots(twelve, {}, {showName: true}).map(slot => slot.name), ['Claude'], 'one provider name');
equal([twelveSlot.split.upper.low, twelveSlot.split.lower.low], [true, false], 'warnings are independent');
equal(paired(twelveSlot), '12% 5h · 78% wk', 'paired text');
const zeroPair = splitSlots(panelSelect([limit('5-hour window', 0), limit('Weekly window', 68)]))[0];
equal([paired(zeroPair), zeroPair.split.upper.low, zeroPair.split.upper.exhausted, zeroPair.split.lower.exhausted],
    ['0% 5h · 68% wk', true, true, false], 'an exhausted half is also low, and only that half');
equal(paired(splitSlots(twelve, {windowTags: false})[0]), '12% · 78%', 'tags off');
equal(paired(splitSlots(twelve, {fiveHourTag: false})[0]), '12% · 78% wk', 'the 5h tag switch affects its half only');
equal(paired(splitSlots(twelve, {weeklyTag: false})[0]), '12% 5h · 78%', 'the wk tag switch affects its half only');
equal(paired(splitSlots(twelve, {values: false})[0]), '! 5h · wk', 'values off keeps the low mark');
equal(paired(splitSlots(twelve, {values: false, windowTags: false})[0]), '!', 'values and tags off');
equal(paired(splitSlots(twelve, {}, {stale: true})[0]), '~12% 5h · ~78% wk', 'stale halves');
equal(paired(splitSlots(panelSelect([limit('5-hour window', 12), limit('Weekly window', 8)]),
    {values: false, windowTags: false}, {stale: true})[0]), '~! · ~!', 'stale low halves without values');
equal(paired(splitSlots(fiveWaiting)[0]), '— 5h · 64% wk', 'expired half');
equal(paired(splitSlots(panelSelect([limit('5-hour window', null), limit('Weekly window', 78)]))[0]),
    'Unlimited 5h · 78% wk', 'unlimited half');
const staleWaiting = splitSlots(panelSelect([fiveExpired, limit('Weekly window', 8)]), {values: false},
    {stale: true})[0].split;
equal([staleWaiting.upper.text, staleWaiting.upper.low, staleWaiting.upper.exhausted, staleWaiting.lower.text],
    ['5h', false, false, '~! wk'], 'an expired half gets no stale or low mark');
const missingHalf = splitSlots(panelSelect([limit('Weekly window', 63)], {scope: partial}), {}, {stale: true})[0];
equal([missingHalf.split.upper.state, missingHalf.split.upper.text, missingHalf.split.lower.text],
    ['missing', '— 5h', '~63% wk'], 'a missing half gets no stale mark');
equal([{split: {upper: {text: '12%'}, lower: {text: ''}}}, {split: {upper: {text: ''}, lower: {text: 'wk'}}},
    {split: {upper: {text: ''}, lower: {text: ''}}}].map(isSlotVisible), [true, true, false],
'either split label makes a slot visible');

const tiny = limit('5-hour window', 0.01);
const [tinySlot] = splitSlots(panelSelect([tiny, limit('Weekly window', 50)]));
const tinyFill = splitHalfArcs(ring, 'upper', tinySlot.split.upper, true)[1];
equal(tinyFill.role, 'low', 'a tiny quota is low');
near((tinyFill.end - tinyFill.start) * ring.radius, 2, 'a tiny quota draws the minimum sliver');
equal([tiny.percent, tinySlot.split.upper.text], [0.01, '<1% 5h'], 'the real percentage is kept');

// A pair of windows, where 'waiting' has passed its reset and 'unlimited' has no percentage.
const pairOf = (upper, lower) => {
    const window = (label, value) => value === 'waiting'
        ? limit(label, 50, past) : limit(label, value === 'unlimited' ? null : value);
    return panelSelect([window('5-hour window', upper), window('Weekly window', lower)]);
};
const combos = [[50, 50], [100, 50], [50, 100], [100, 100], [0, 0], [0, 1], [1, 0], [0, 'waiting'],
    ['waiting', 'unlimited'], ['unlimited', 100]];
equal(combos.map(([upper, lower]) => {
    const [slot] = splitSlots(pairOf(upper, lower));
    return ['upper', 'lower'].map(position => {
        const bounds = ring[position];
        const arcs = splitHalfArcs(ring, position, slot.split[position], true);
        check(arcs.every(arc => bounds.start <= arc.start && arc.start < arc.end && arc.end <= bounds.end),
            `${upper}/${lower} ${position} arcs stay inside their half`);
        return arcs.map(arc => arc.role).join('+');
    });
}), [
    ['track+accent', 'track+accent'],
    ['track+accent', 'track+accent'],
    ['track+accent', 'track+accent'],
    ['track+accent', 'track+accent'],
    ['track+exhausted+exhausted', 'track+exhausted+exhausted'],
    ['track+exhausted+exhausted', 'track+low'],
    ['track+low', 'track+exhausted+exhausted'],
    ['track+exhausted+exhausted', 'waiting'],
    ['waiting', 'accent+accent+accent+accent'],
    ['accent+accent+accent+accent', 'track+accent'],
], 'every combination draws its own shapes');
const fillEnd = (upper, lower, position) =>
    splitHalfArcs(ring, position, splitSlots(pairOf(upper, lower))[0].split[position], true)[1].end;
near(fillEnd(50, 50, 'upper'), 3 * Math.PI / 2, '50% upper fill ends at 12 o\'clock');
near(fillEnd(50, 50, 'lower'), Math.PI / 2, '50% lower fill ends at 6 o\'clock');
near(fillEnd(100, 50, 'upper'), ring.upper.end, 'a full upper half stops before the seam');
near(2 * Math.PI - fillEnd(100, 100, 'upper') + ring.lower.start, 2 * ring.gapAngle, 'full halves stay separated');
near(fillEnd(100, 100, 'lower'), ring.lower.end, 'a full lower half stops before the seam');

equal([[65, 12], ['waiting', 38], ['unlimited', 41], ['waiting', 'waiting'], [0, 'unlimited']]
    .map(([upper, lower]) => lowestPercent(pairOf(upper, lower).limits)), [12, 38, 41, null, 0],
'overflow ranks only active halves, including the lower one');
const grayed = selection => {
    const numeric = slotLimits(splitSlots(selection)).filter(item => Number.isFinite(item.percent));
    return numeric.length > 0 && numeric.every(item => item.percent === 0);
};
equal([[0, 70], [0, 0], [0, 'waiting'], ['waiting', 'waiting'], ['unlimited', 'unlimited'], [0, 'unlimited']]
    .map(([upper, lower]) => grayed(pairOf(upper, lower))), [false, true, true, false, false, true],
'grayscale needs every active percentage exhausted');
equal(slotLimits(splitSlots(fiveWaiting)).map(item => item.percent), [64], 'slotLimits skips waiting halves');
equal(slotLimits(draw(crossGroup)).map(item => item.percent), [10, 20], 'slotLimits keeps standard slots');
equal(slotLimits(draw({limits: [], hidden: false})), [], 'slotLimits skips empty slots');

const describe = (selection, age = null) => meterDescription('Claude', 'claude', selection, display, age);
equal(describe(twelve), 'Claude, 5-hour window, 12% left, Low, Weekly window, 78% left',
    'a split ring describes both windows');
equal(describe(panelSelect([fiveExpired, limit('Weekly window', 78)])),
    'Claude, 5-hour window, Waiting for updated quota, Weekly window, 78% left', 'an expired half is described');
equal(meterDescription('Codex', 'codex', panelSelect([limit('5-hour window', 0)],
    {provider: 'codex', scope: nextPairScope('codex', [limit('5-hour window', 0)], complete)}), display),
'Codex, 5-hour window, 0% left, Exhausted, Weekly window, quota unavailable', 'a missing half is described');
equal(describe(panelSelect([fiveExpired, weekExpired])),
    'Claude, 5-hour window, Waiting for updated quota, Weekly window, Waiting for updated quota',
    'two waiting halves are described without any active window');
equal(describe(panelSelect([limit('5-hour window', null), limit('Weekly window', 78)])),
    'Claude, 5-hour window, Unlimited, Weekly window, 78% left', 'an unlimited half is described');
equal(describe(twelve, 'Updated 5 min ago'),
    'Claude, 5-hour window, 12% left, Low, Weekly window, 78% left, approximate, Updated 5 min ago',
    'a stale split ring is approximate once');
equal(describe(panelSelect([fiveExpired, weekExpired]), 'Updated 5 min ago').includes('approximate'), false,
    'no age without an active reading');

// The schema must keep matching the code that depends on it.
const schemaFile = Gio.File.new_for_uri(import.meta.url).get_parent().resolve_relative_path(
    'schemas/org.gnome.shell.extensions.ai-usage-panel.gschema.xml');
const schema = new TextDecoder().decode(schemaFile.load_contents(null)[1]);
const keep = schema.match(/<key name="overflow-count"[^]*?<range min="(\d+)" max="(\d+)"\/>\s*<default>(\d+)</);
equal(keep.slice(1).map(Number), [1, providers.length - 1, 2], 'crowded-bar count range and default');

print('format tests passed');
