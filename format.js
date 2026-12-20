// SPDX-License-Identifier: GPL-3.0-or-later
// Pure formatting and selection helpers. Keep this free of GNOME imports so it can be tested.

const DATE_ONLY_LENGTH = 10;
const MODEL_SEPARATOR = ' — ';

export function displayPercent(percent) {
    if (percent === null)
        return 'Unlimited';
    if (percent > 0 && percent < 1)
        return '<1%';
    if (percent > 99 && percent < 100)
        return `${percent.toFixed(1)}%`;
    return `${Math.round(percent)}%`;
}

export function isSpendOnly(limit) {
    return limit.percent === null && Boolean(limit.amount);
}

const RING_STROKE = 1.6;
const RING_CLEARANCE = 1;

// Split ring geometry, in logical px. The upper half is the 5-hour window and the lower half the
// weekly window. The midline gap is measured at the inner edge of the widest stroke.
const SPLIT_WARNING_STROKE = 2.4;
const SPLIT_RADIUS_INSET = 1.5;
const SPLIT_MIDLINE_GAP = 4;
const SPLIT_MIN_FILL = 2;
const SPLIT_MARK_LENGTH = 2;
const SPLIT_DASH_COUNT = 4;
const SPLIT_DASH_RATIO = 0.55;
const SPLIT_TRACK_ALPHA = {upper: 0.6, lower: 0.5};
const SPLIT_ACCENT_ALPHA = {upper: 1, lower: 0.82};
const SPLIT_ZERO_ALPHA = 0.95;
const SPLIT_WAITING_ALPHA = 0.65;

// Logical px. One square allocation holds the ring and the logo. Only a
// visible ring caps the logo, so it never touches the stroke. A split ring
// keeps the cap of its thicker warning stroke, so the logo never resizes.
export function slotSizes(ringSize, logoSize, ring, logo, split = false) {
    const clamp = (value, low, high) => Math.min(high, Math.max(low, Math.round(Number(value)) || low));
    const ringPx = clamp(ringSize, 16, 28);
    const requested = clamp(logoSize, 8, 28);
    const cap = Math.max(1, split ? ringPx - 8 : Math.floor(ringPx - 2 * (RING_STROKE + RING_CLEARANCE)));
    const logoPx = ring ? Math.min(requested, cap) : requested;
    return {dial: ring ? ringPx : logo ? logoPx : 0, logo: logo ? logoPx : 0};
}

// Cairo angles: 0 is 3 o'clock and angles grow clockwise. The upper half runs from 9 to 3
// o'clock through 12, and the lower half from 3 to 9 o'clock through 6. Null when the
// allocation is too small to keep the midline gaps open.
export function splitRingLayout(diameter) {
    if (!Number.isFinite(diameter))
        return null;
    const radius = diameter / 2 - SPLIT_RADIUS_INSET;
    const innerRadius = radius - SPLIT_WARNING_STROKE / 2;
    if (innerRadius <= SPLIT_MIDLINE_GAP / 2)
        return null;
    const gapAngle = Math.asin(SPLIT_MIDLINE_GAP / (2 * innerRadius));
    const span = Math.PI - 2 * gapAngle;
    return {
        radius,
        innerRadius,
        gapAngle,
        span,
        length: radius * span,
        upper: {start: Math.PI + gapAngle, end: 2 * Math.PI - gapAngle},
        lower: {start: gapAngle, end: Math.PI - gapAngle},
    };
}

// The angle a remaining percentage fills. Any positive value fills at least SPLIT_MIN_FILL px,
// so a tiny quota stays distinct from an exhausted one.
export function splitFillSpan(layout, percent) {
    if (!Number.isFinite(percent) || percent <= 0)
        return 0;
    if (percent >= 100)
        return layout.span;
    return Math.min(layout.span, Math.max(layout.span * percent / 100, SPLIT_MIN_FILL / layout.radius));
}

// Evenly spaced dashes, inset from both seams, for an unlimited half.
export function splitDashArcs(half) {
    const step = (half.end - half.start) / SPLIT_DASH_COUNT;
    const margin = step * (1 - SPLIT_DASH_RATIO) / 2;
    return Array.from({length: SPLIT_DASH_COUNT}, (_, index) => ({
        start: half.start + index * step + margin,
        end: half.start + (index + 1) * step - margin,
    }));
}

// The arcs one half draws, in painting order. `position` is 'upper' or 'lower', and `part` is a
// split half from panelSlots(). Each shape is distinct: a positive quota fills from the start of
// its track, 0% marks both ends of an empty track, an unavailable window is one floating centered
// dash, and an unlimited quota is four dashes.
export function splitHalfArcs(layout, position, part, dashUnlimited) {
    const half = layout[position];
    const arc = (role, start, end, width, alpha) => ({role, start, end, width, alpha});
    const accentAlpha = SPLIT_ACCENT_ALPHA[position];
    const track = arc('track', half.start, half.end, RING_STROKE, SPLIT_TRACK_ALPHA[position]);
    const mark = Math.min(SPLIT_MARK_LENGTH / layout.radius, layout.span / 2);
    if (part.state === 'unlimited') {
        if (!dashUnlimited)
            return [arc('accent', half.start, half.end, RING_STROKE, accentAlpha)];
        return splitDashArcs(half).map(dash => arc('accent', dash.start, dash.end, RING_STROKE, accentAlpha));
    }
    if (part.state === 'numeric') {
        const sweep = splitFillSpan(layout, part.limit.percent);
        if (sweep > 0) {
            return [track, part.low
                ? arc('low', half.start, half.start + sweep, SPLIT_WARNING_STROKE, 1)
                : arc('accent', half.start, half.start + sweep, RING_STROKE, accentAlpha)];
        }
        const role = part.exhausted ? 'exhausted' : 'zero';
        const alpha = part.exhausted ? 1 : SPLIT_ZERO_ALPHA;
        return [
            track,
            arc(role, half.start, half.start + mark, SPLIT_WARNING_STROKE, alpha),
            arc(role, half.end - mark, half.end, SPLIT_WARNING_STROKE, alpha),
        ];
    }
    // Expired or missing: no track, so it never reads as an empty or full quota.
    const middle = (half.start + half.end) / 2;
    return [arc('waiting', middle - mark, middle + mark, RING_STROKE, SPLIT_WAITING_ALPHA)];
}

export function isUnlimited(limit) {
    return limit.percent === null && !limit.amount;
}

export function displayLimit(limit) {
    return isSpendOnly(limit) ? limit.amount : displayPercent(limit.percent);
}

function resetDate(value) {
    if (!value)
        return null;
    const date = new Date(value.length === DATE_ONLY_LENGTH ? `${value}T00:00:00` : value);
    return Number.isFinite(date.getTime()) ? date : null;
}

export function isExpired(limit, now = Date.now()) {
    const reset = resetDate(limit.reset);
    if (!reset)
        return false;
    if (limit.reset.length === DATE_ONLY_LENGTH)
        reset.setDate(reset.getDate() + 1);
    return reset.getTime() <= now;
}

// 'first' is the first unexpired window. 'lowest' ranks only reported percentages
// and falls back to the first unexpired window when there are none.
export function selectLimit(limits, policy, now = Date.now()) {
    const active = limits.filter(limit => !isExpired(limit, now));
    if (policy === 'lowest') {
        const ranked = active.filter(limit => Number.isFinite(limit.percent));
        if (ranked.length)
            return ranked.reduce((lowest, limit) => limit.percent < lowest.percent ? limit : lowest);
    }
    return active[0] ?? null;
}

// Antigravity prefixes quota windows with their model group.
export function modelGroup(providerId, limit) {
    if (providerId !== 'agy' || !limit.label.includes(MODEL_SEPARATOR))
        return null;
    return limit.label.split(MODEL_SEPARATOR, 1)[0].replace(/\s+models?$/i, '');
}

export function shortGroupTag(group) {
    if (!group)
        return null;
    if (/^gemini$/i.test(group))
        return 'Gem';
    const geminiSub = group.match(/^gemini\s+(.+)$/i);
    if (geminiSub)
        return `Gem ${geminiSub[1]}`;
    if (/claude.*gpt/i.test(group))
        return 'C+G';
    return group;
}

export function groupColor(provider, limit) {
    const group = limit ? modelGroup(provider.id, limit) : null;
    if (!group)
        return provider.color;
    if (/claude|gpt|3p/i.test(group))
        return [0.96, 0.56, 0.39];
    if (/gemini\s+flash/i.test(group))
        return [0.35, 0.73, 0.99];
    return provider.color;
}

export function windowTag(providerId, limit) {
    const name = modelGroup(providerId, limit)
        ? limit.label.split(MODEL_SEPARATOR).pop()
        : limit.label;
    if (/\b(?:5|five)[- ]?hour/i.test(name))
        return '5h';
    if (/\bweek(?:ly)?\b/i.test(name))
        return 'wk';
    if (/\bmonth(?:ly)?\b/i.test(name))
        return 'mo';
    return null;
}

export function isLow(limit, threshold) {
    return Number.isFinite(limit.percent) && limit.percent <= threshold;
}

// The suffixes of the panel-show-* and menu-show-* window settings.
export const windowKinds = ['five-hour', 'weekly', 'other'];

export function windowKind(providerId, limit) {
    const tag = windowTag(providerId, limit);
    if (tag === '5h')
        return 'five-hour';
    return tag === 'wk' ? 'weekly' : 'other';
}

// `hidden` means the settings hide everything, which differs from having no data.
export function visibleWindows(providerId, limits, kinds) {
    const allowed = limits.filter(limit => kinds.has(windowKind(providerId, limit)));
    return {limits: allowed, hidden: !kinds.size || (limits.length > 0 && !allowed.length)};
}

function selectOne(providerId, limits, {policy, fallback}, now) {
    if (policy === 'lowest' || policy === 'first')
        return [selectLimit(limits, policy, now)].filter(Boolean);
    let selected = [selectLimit(limits.filter(limit => windowKind(providerId, limit) === policy), 'lowest', now)]
        .filter(Boolean);
    if (!selected.length && fallback !== 'none')
        selected = [selectLimit(limits, fallback, now)].filter(Boolean);
    return selected;
}

function groupOrder(providerId, limits) {
    const groups = [];
    for (const limit of limits) {
        const group = modelGroup(providerId, limit);
        if (group && !groups.includes(group))
            groups.push(group);
    }
    // Keep Gemini groups ahead of third-party groups so the primary logo slot stays Gemini.
    return groups.sort((a, b) => Number(!/^gemini/i.test(a)) - Number(!/^gemini/i.test(b)));
}

function selectGroupLimits(providerId, limits, {policy, fallback}, now) {
    if (policy === 'both') {
        let selected = ['five-hour', 'weekly']
            .map(kind => selectLimit(limits.filter(limit => windowKind(providerId, limit) === kind), 'lowest', now))
            .filter(Boolean);
        if (!selected.length && fallback !== 'none')
            selected = [selectLimit(limits, fallback, now)].filter(Boolean);
        return selected;
    }
    return selectOne(providerId, limits, {policy, fallback}, now);
}

// The windows a top-bar meter shows, with 5-hour always before weekly. Hidden
// kinds are removed first, so a fallback cannot bring one back.
export function selectLimits(providerId, limits, {policy, fallback, kinds}, now = Date.now()) {
    const {limits: allowed, hidden} = visibleWindows(providerId, limits, kinds);
    if (providerId === 'agy') {
        const groups = groupOrder(providerId, allowed);
        if (groups.length > 1) {
            const selected = groups.flatMap(group =>
                selectGroupLimits(providerId, allowed.filter(limit => modelGroup(providerId, limit) === group),
                    {policy, fallback}, now));
            return {limits: selected, hidden};
        }
    }

    return {limits: selectGroupLimits(providerId, allowed, {policy, fallback}, now), hidden};
}

const PAIR_KINDS = ['five-hour', 'weekly'];

// A 5-hour or weekly window with a percentage, or an unlimited one. Spending never pairs.
function isPairWindow(providerId, limit) {
    return PAIR_KINDS.includes(windowKind(providerId, limit)) &&
        (Number.isFinite(limit.percent) || isUnlimited(limit));
}

function singlePairScope(providerId, limits, previous = null) {
    if (!limits.length)
        return null;
    const group = modelGroup(providerId, limits[0]);
    const paired = limits.filter(limit => isPairWindow(providerId, limit));
    const reported = PAIR_KINDS.filter(kind => paired.some(limit => windowKind(providerId, limit) === kind));
    if (reported.length === PAIR_KINDS.length)
        return {group, complete: true};
    if (reported.length === 1 && previous?.complete && previous.group === group &&
        paired.length === limits.length)
        return {group, complete: false};
    return null;
}

// Whether a successful report keeps a split ring, and for which Antigravity model groups. A report
// with both windows, expired or not, starts a pair. One report with only one of them keeps it, so
// a briefly missing window does not change the layout, but a second one in a row ends it.
// Antigravity with several model groups tracks each group independently.
export function nextPairScope(providerId, limits, previous = null) {
    if (!Array.isArray(limits) || !limits.length)
        return null;
    const groups = new Set(limits.map(limit => modelGroup(providerId, limit)));
    // Ungrouped windows next to grouped ones never pair.
    if (groups.has(null) && groups.size > 1)
        return null;
    if (groups.size === 1) {
        const [group] = groups;
        const prev = Array.isArray(previous)
            ? previous.find(item => item.group === group) ?? null
            : previous;
        return singlePairScope(providerId, limits, prev);
    }
    const prevByGroup = new Map(
        (Array.isArray(previous) ? previous : previous ? [previous] : []).map(item => [item.group, item]),
    );
    const scopes = groupOrder(providerId, limits)
        .map(group => singlePairScope(providerId,
            limits.filter(limit => modelGroup(providerId, limit) === group),
            prevByGroup.get(group) ?? null))
        .filter(Boolean);
    return scopes.length ? scopes : null;
}

function buildSplit(providerId, group, rawLimits, selectedLimits, now) {
    const half = kind => {
        const limit = selectedLimits.find(item => windowKind(providerId, item) === kind);
        if (limit)
            return {kind, state: isUnlimited(limit) ? 'unlimited' : 'numeric', limit};
        const reported = rawLimits.filter(item => windowKind(providerId, item) === kind && isPairWindow(providerId, item));
        const expired = reported.length > 0 && reported.every(item => isExpired(item, now));
        return {kind, state: expired ? 'expired' : 'missing', limit: null};
    };
    return {group, upper: half('five-hour'), lower: half('weekly')};
}

// selectLimits() plus, for the 5-hour and weekly view with rings, a `split` (or `groups` when
// Antigravity reports several model groups) that binds each half to its window kind, never to a
// position in `limits`. A half without an active window is 'expired' when every reported window of
// its kind has passed its reset, and 'missing' otherwise.
export function selectPanelLimits(providerId, limits, {policy, fallback, kinds, rings, pairScope}, now = Date.now()) {
    const selection = selectLimits(providerId, limits, {policy, fallback, kinds}, now);
    if (policy !== 'both' || !rings || !kinds.has('five-hour') || !kinds.has('weekly') ||
        selection.hidden || !pairScope)
        return selection;
    const rawGroups = new Set(limits.map(limit => modelGroup(providerId, limit)));
    if (rawGroups.has(null) && rawGroups.size > 1)
        return selection;
    const scopeFor = group => Array.isArray(pairScope)
        ? pairScope.find(item => item.group === group) ?? null
        : pairScope.group === group ? pairScope : null;

    if (providerId === 'agy') {
        const {limits: allowed} = visibleWindows(providerId, limits, kinds);
        const groups = groupOrder(providerId, allowed);
        if (groups.length > 1) {
            const entries = groups.map(group => {
                const groupAllowed = allowed.filter(limit => modelGroup(providerId, limit) === group);
                const groupLimits = limits.filter(limit => modelGroup(providerId, limit) === group);
                const picked = selectGroupLimits(providerId, groupAllowed, {policy, fallback}, now);
                const scope = scopeFor(group);
                const canSplit = Boolean(scope) && picked.every(limit => isPairWindow(providerId, limit));
                return {
                    group,
                    limits: picked,
                    split: canSplit ? buildSplit(providerId, group, groupLimits, picked, now) : null,
                };
            });
            if (!entries.some(entry => entry.split))
                return selection;
            return {
                limits: entries.flatMap(entry => entry.limits),
                hidden: false,
                groups: entries,
            };
        }
    }

    const {limits: allowed} = visibleWindows(providerId, limits, kinds);
    const allowedGroups = new Set(allowed.map(limit => modelGroup(providerId, limit)));
    if (allowedGroups.size !== 1)
        return selection;
    const [group] = allowedGroups;
    const scope = scopeFor(group);
    if (!scope || !selection.limits.every(limit => isPairWindow(providerId, limit)))
        return selection;
    const groupLimits = limits.filter(limit => modelGroup(providerId, limit) === scope.group);
    return {
        limits: selection.limits,
        hidden: false,
        split: buildSplit(providerId, scope.group, groupLimits, selection.limits, now),
    };
}

// The lowest reported percentage, or null when none is known.
export function lowestPercent(limits) {
    const known = limits.map(limit => limit.percent).filter(Number.isFinite);
    return known.length ? Math.min(...known) : null;
}

export function isSlotVisible(slot) {
    return Boolean(slot.name || slot.groupTag || slot.text || slot.split?.upper.text || slot.split?.lower.text ||
        slot.ring || slot.logo);
}

const KIND_TAGS = {'five-hour': '5h', weekly: 'wk'};
const KIND_NAMES = {'five-hour': '5-hour window', weekly: 'Weekly window'};

// The window tag a top-bar label shows, when its switches allow it.
function shownTag(tag, options) {
    if (!tag || !options.windowTags)
        return null;
    return ({'5h': options.fiveHourTag, wk: options.weeklyTag, mo: options.monthlyTag}[tag] ?? true) ? tag : null;
}

// `~` marks a stale reading, and `!` a low one whose value is hidden.
function labelText(value, tag, {stale = false, low = false} = {}) {
    return [`${stale ? '~' : ''}${value}${low && !value ? '!' : ''}`, tag].filter(Boolean).join(' ');
}

// One half of a split ring's text and warnings. An unavailable half shows `—` and never `~` or `!`.
function panelPart(half, options, stale) {
    const {kind, state, limit} = half;
    const tag = shownTag(KIND_TAGS[kind], options);
    if (!limit)
        return {kind, state, limit: null, text: labelText(options.values ? '—' : '', tag), low: false, exhausted: false};
    const low = options.lowIndicator && isLow(limit, options.lowThreshold);
    return {
        kind,
        state,
        limit,
        text: labelText(options.values ? displayLimit(limit) : '', tag, {stale, low}),
        low,
        exhausted: low && limit.percent === 0,
    };
}

function showGroupTag(group, multiGroup, options) {
    return Boolean(group) && (
        (multiGroup && (options.values || options.spend || options.rings || options.windowTags)) ||
        (options.windowTags && options.modelGroup)
    );
}

function splitSlot(split, options, stale, {logo, multiGroup}) {
    return {
        split: {
            upper: panelPart(split.upper, options, stale),
            lower: panelPart(split.lower, options, stale),
        },
        name: null,
        groupTag: showGroupTag(split.group, multiGroup, options) ? shortGroupTag(split.group) : null,
        ring: true,
        logo,
    };
}

function standardSlot(providerId, limit, hidden, options, stale, {logo, multiGroup}) {
    const spend = Boolean(limit) && isSpendOnly(limit);
    let value = '';
    if (limit && (spend ? options.spend : options.values))
        value = displayLimit(limit);
    else if (!limit && !hidden && (options.values || options.spend))
        value = '—';
    const low = Boolean(limit) && options.lowIndicator && isLow(limit, options.lowThreshold);
    const exhausted = low && limit.percent === 0;
    const group = limit ? modelGroup(providerId, limit) : null;
    const groupTag = showGroupTag(group, multiGroup, options) ? shortGroupTag(group) : null;
    const tag = shownTag(limit ? windowTag(providerId, limit) : null, options);
    return {
        limit,
        low,
        exhausted,
        name: null,
        groupTag,
        text: labelText(value, tag, {stale: Boolean(limit) && stale, low}),
        ring: options.rings && !hidden && !(options.compactSpend && spend),
        logo,
    };
}

// What each part of a top-bar meter draws. The first slot carries the logo and name. A split
// selection is one slot whose `split` holds the 5-hour and weekly halves, or one split slot per
// Antigravity model group.
export function panelSlots(providerId, {limits, hidden, split, groups}, options, {name, showName, stale}) {
    let slots;
    if (split) {
        slots = [splitSlot(split, options, stale, {logo: options.logos, multiGroup: false})];
    } else if (groups) {
        const multiGroup = groups.filter(entry => entry.split || entry.limits.length).length > 1;
        let first = true;
        slots = groups.flatMap(entry => {
            if (entry.split) {
                const slot = splitSlot(entry.split, options, stale, {logo: first && options.logos, multiGroup});
                first = false;
                return [slot];
            }
            return entry.limits.map(limit => {
                const slot = standardSlot(providerId, limit, hidden, options, stale,
                    {logo: first && options.logos, multiGroup});
                first = false;
                return slot;
            });
        });
        if (!slots.length)
            slots = [standardSlot(providerId, null, hidden, options, stale, {logo: options.logos, multiGroup: false})];
    } else {
        const distinct = new Set(limits.map(limit => modelGroup(providerId, limit)).filter(Boolean));
        const multiGroup = distinct.size > 1;
        slots = (limits.length ? limits : [null]).map((limit, index) =>
            standardSlot(providerId, limit, hidden, options, stale, {logo: index === 0 && options.logos, multiGroup}));
    }
    // A name that is the only visible part stays, even when crowded names are hidden.
    if (showName || (options.showNames && !slots.some(isSlotVisible)))
        slots[0].name = name;
    return slots;
}

// The active windows that slots draw, in display order. Unavailable split halves are left out.
export function slotLimits(slots) {
    return slots.flatMap(slot => slot.split ? [slot.split.upper.limit, slot.split.lower.limit] : [slot.limit])
        .filter(Boolean);
}

function limitDescription(providerId, limit, options) {
    const parts = [limit.label];
    if (modelGroup(providerId, limit))
        parts.push('model group limit');
    parts.push(Number.isFinite(limit.percent) ? `${displayLimit(limit)} left` : displayLimit(limit));
    if (options.lowIndicator && isLow(limit, options.lowThreshold))
        parts.push(limit.percent === 0 ? 'Exhausted' : 'Low');
    return parts;
}

function splitPartsDescription(providerId, split, options, includeGroup) {
    const parts = [];
    for (const half of [split.upper, split.lower]) {
        if (half.limit) {
            parts.push(...limitDescription(providerId, half.limit, options));
        } else {
            const label = includeGroup && split.group
                ? `${split.group} ${KIND_NAMES[half.kind]}`
                : KIND_NAMES[half.kind];
            parts.push(label, half.state === 'expired' ? 'Waiting for updated quota' : 'quota unavailable');
        }
    }
    return parts;
}

// Screen readers get every selected window by name, whatever is drawn. A split ring always
// describes both halves, including one that is waiting for a new reading.
export function meterDescription(title, providerId, {limits, hidden, split, groups}, options, age = null) {
    if (split) {
        const halves = [split.upper, split.lower];
        const parts = [title, ...splitPartsDescription(providerId, split, options, false)];
        if (age && halves.some(half => half.limit))
            parts.push(`approximate, ${age}`);
        return parts.join(', ');
    }
    if (groups) {
        const parts = [title];
        const includeGroup = groups.length > 1;
        for (const entry of groups) {
            if (entry.split)
                parts.push(...splitPartsDescription(providerId, entry.split, options, includeGroup));
            else
                parts.push(...entry.limits.flatMap(limit => limitDescription(providerId, limit, options)));
        }
        if (age && limits.length)
            parts.push(`approximate, ${age}`);
        return parts.join(', ');
    }
    if (!limits.length)
        return `${title} ${hidden ? 'quota windows hidden in Preferences' : 'quota unavailable'}`;
    const parts = [title, ...limits.flatMap(limit => limitDescription(providerId, limit, options))];
    if (age)
        parts.push(`approximate, ${age}`);
    return parts.join(', ');
}

// Returns the ids of the `count` lowest percentages. Unknown values rank last,
// and ties keep their original order.
export function pickLowest(items, count) {
    const rank = item => Number.isFinite(item.percent) ? item.percent : Number.MAX_VALUE;
    const ordered = items.map((item, index) => ({item, index}));
    ordered.sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index);
    return new Set(ordered.slice(0, count).map(entry => entry.item.id));
}

function duration(minutes) {
    if (minutes < 60)
        return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24)
        return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
    const days = Math.floor(hours / 24);
    return hours % 24 ? `${days} d ${hours % 24} h` : `${days} d`;
}

export function updatedAgo(readAt, now = Date.now()) {
    const minutes = Math.floor(Math.max(0, now - readAt) / 60_000);
    return minutes < 1 ? 'Updated just now' : `Updated ${duration(minutes)} ago`;
}

export function isStale(readAt, refreshSeconds, now = Date.now()) {
    return Boolean(readAt) && now - readAt > 2 * refreshSeconds * 1_000;
}

export function migrateRefreshInterval(settings) {
    const minutes = settings.get_user_value('refresh-minutes');
    if (minutes && !settings.get_user_value('refresh-seconds') &&
        settings.set_int('refresh-seconds', minutes.unpack() * 60))
        settings.reset('refresh-minutes');
}

// A user who turned the top-bar low quota mark off had it off in the dropdown too, before the
// dropdown got its own switch. The marker makes this run once, so resetting the new switch later
// is never undone.
export function migrateLowQuotaMarks(settings) {
    if (settings.get_boolean('low-quota-migrated'))
        return;
    const topBar = settings.get_user_value('low-quota-indicator');
    const dropdown = settings.get_user_value('menu-low-quota-indicator');
    if (topBar && topBar.unpack() === false && !dropdown &&
        !settings.set_boolean('menu-low-quota-indicator', false))
        return;
    settings.set_boolean('low-quota-migrated', true);
}

// The views a provider can pick. A provider may also inherit the global view.
export const quotaViews = ['lowest', 'first', 'five-hour', 'weekly', 'both'];

// `overrides` maps provider ids to views. Anything missing or invalid inherits.
export function providerView(overrides, id) {
    const stored = overrides && typeof overrides === 'object' && Object.hasOwn(overrides, id)
        ? overrides[id] : null;
    return quotaViews.includes(stored) ? stored : 'inherit';
}

export function providerPolicy(overrides, id, policy) {
    const view = providerView(overrides, id);
    return view === 'inherit' ? policy : view;
}

// Returns a new overrides object. Inheriting removes the entry; other providers' entries stay.
export function withProviderView(overrides, id, view) {
    const entries = overrides && typeof overrides === 'object'
        ? Object.entries(overrides).filter(([key, value]) => key !== id && typeof value === 'string') : [];
    if (quotaViews.includes(view))
        entries.push([id, view]);
    return Object.fromEntries(entries);
}

// The present provider ids in the preferred order. Unknown and repeated ids in `preferred` are
// skipped, and providers it does not mention follow in their default order.
export function orderProviders(ids, preferred) {
    const present = new Set(ids);
    const ordered = [];
    const seen = new Set();
    for (const id of [...(Array.isArray(preferred) ? preferred : []), ...ids]) {
        if (present.has(id) && !seen.has(id)) {
            seen.add(id);
            ordered.push(id);
        }
    }
    return ordered;
}

// The list to store after moving `id` by `delta` places, or null when it cannot move. Ids that are
// not present, such as a newer version's providers, are kept after the others.
export function moveProvider(ids, preferred, id, delta) {
    const ordered = orderProviders(ids, preferred);
    const from = ordered.indexOf(id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= ordered.length)
        return null;
    [ordered[from], ordered[to]] = [ordered[to], ordered[from]];
    const kept = (Array.isArray(preferred) ? preferred : [])
        .filter(other => typeof other === 'string' && !ordered.includes(other));
    return [...ordered, ...new Set(kept)];
}

// A date without a time has no countdown.
export function resetText(value, {countdown, clock}, now = Date.now()) {
    const date = resetDate(value);
    if (!date || (!countdown && !clock))
        return null;
    const dateOnly = value.length === DATE_ONLY_LENGTH;
    const remaining = date.getTime() - now;
    const until = countdown && !dateOnly && remaining > 0
        ? `in ${remaining < 60_000 ? '<1 min' : duration(Math.floor(remaining / 60_000))}`
        : null;
    if (!clock)
        return until ? `Resets ${until}` : null;
    const timeStyle = dateOnly ? {} : {hour: 'numeric', minute: '2-digit'};
    const when = new Intl.DateTimeFormat(undefined, {month: 'short', day: 'numeric', ...timeStyle}).format(date);
    return until ? `Resets ${when} (${until})` : `Resets ${when}`;
}

export function cooldownText(secondsLeft) {
    const whole = Math.max(1, Math.ceil(secondsLeft));
    return whole < 60 ? `${whole} s` : `${Math.ceil(whole / 60)} min`;
}
