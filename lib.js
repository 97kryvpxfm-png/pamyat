// Чистая логика без таверны и браузера. Проверяется тестами в tests/lib.test.mjs.

export const SECTIONS = [
    ['now', 'сейчас', 'Сейчас'],
    ['threads', 'незакрытые_нити', 'Нити'],
    ['secrets', 'секреты', 'Секреты'],
    ['met', 'кто_с_кем_встречался', 'Встречи'],
    ['relations', 'отношения', 'Отношения'],
    ['events', 'события', 'События'],
    ['moments', 'памятные_моменты', 'Моменты'],
    ['items', 'вещи', 'Вещи'],
    ['personaFacts', 'факты_персоны', 'Факты о персоне'],
    ['botFacts', 'факты_бота', 'Факты о боте'],
    ['facts', 'постоянное', 'Постоянное'],
];

const HERO_FACT_SECTIONS = new Set(['personaFacts', 'botFacts']);

export const FORBIDDEN = ['по-прежнему', 'до сих пор', 'всё ещё', 'все еще', 'всё так же', 'все так же', 'ещё более', 'еще более', 'стал ещё', 'стала ещё', 'как и раньше', 'больше не'];
// Суть: характер и манера речи по описанию героя. Пишется один раз, потом не меняется.
const ESSENCE = 'одно предложение, до 200 символов: характер и как говорит (тон, длина фраз, словечки, как держится с людьми), только по описанию героя в анкеты_героев, не по сообщениям. Без фактов анкеты: имени, возраста, работы, семьи, внешности, сюжета.';

export const DEFAULTS = {
    enabled: true,
    batchGame: 20,
    batchPass: 50,
    keepLast: 10,
    timeoutMin: 10,
    piecesTop: 12,
    cardsTop: 4,
    scoreMin: 0.35,
    memoryLimit: 14000,
    promoteAfter: 3,
    forgetAfter: 300,
    vectorSource: 'none',
    koboldUrl: 'http://127.0.0.1:5001',
    ollamaUrl: 'http://127.0.0.1:11434',
    ollamaModel: 'bge-m3',
    googleModel: 'gemini-embedding-001',
    profile: '',
    model: '',
    secrets: {},
    maxTokens: 20000,
    icon: true,
    links: true,
    review: true,
};

export function emptyMemory(id = '') {
    return {
        version: 1,
        id,
        chat: '',
        processed: null,
        sections: {},
        archive: [],
        cards: [],
        clarifications: [],
        questions: [],
        arcHint: null,
        arcEnd: null,
        arcName: '',
        hiddenRanges: null,
        inFlight: null,
    };
}

export const cleanDash = (s) => String(s ?? '').replace(/\s*—\s*/g, ' - ').replace(/^ - /gm, '- ').trim();

export function hash(text) {
    let h = 5381;
    for (const c of String(text)) h = ((h * 33) ^ c.codePointAt(0)) >>> 0;
    return h.toString(36);
}

export const anchorOf = (message, idx) => ({ idx, send_date: String(message?.send_date ?? ''), hash: hash(message?.mes ?? '') });

// Сообщения могут удаляться, поэтому «обработано до» ищется по самому сообщению, а не по номеру.
// Возвращает количество обработанных сообщений.
export function processedCount(chat, anchor) {
    if (!anchor) return 0;
    const matches = (i) => chat[i] && String(chat[i].send_date ?? '') === anchor.send_date && hash(chat[i].mes ?? '') === anchor.hash;
    for (let i = Math.min(anchor.idx, chat.length - 1); i >= 0; i--) if (matches(i)) return i + 1;
    for (let i = anchor.idx + 1; i < chat.length; i++) if (matches(i)) return i + 1;
    // Само сообщение удалено: считаем, что оно стояло на том же месте.
    return Math.min(anchor.idx + 1, chat.length);
}

const VISIBILITY_KEY = 'pamyat_visibility';

export function migrateChatVisibility(chat, memory, end) {
    if (!Array.isArray(memory.hiddenRanges)) return false;
    let changed = false;
    const mark = (message, state) => {
        message.extra ??= {};
        if (message.extra[VISIBILITY_KEY] !== undefined) return;
        message.extra[VISIBILITY_KEY] = state;
        changed = true;
    };
    for (const [first, last] of memory.hiddenRanges) {
        const from = chat.findIndex((message) => String(message.send_date ?? '') === String(first));
        if (from < 0) continue;
        const to = chat.findIndex((message, index) => index >= from && String(message.send_date ?? '') === String(last));
        for (let i = from; i <= to; i++) {
            mark(chat[i], chat[i].is_system ? 'hidden' : 'opened');
        }
    }
    // В старой версии «Открыть скрытое» очищало диапазоны целиком.
    for (let i = 0; i < end; i++) {
        if (!chat[i].is_system) mark(chat[i], 'opened');
    }
    memory.hiddenRanges = null;
    return changed;
}

export function updateChatVisibility(chat, end, processed, action = 'sync') {
    let changed = false;
    const toggled = new Map();
    for (let i = 0; i < chat.length; i++) {
        const message = chat[i];
        const state = message.extra?.[VISIBILITY_KEY];
        let next = state;
        let hidden = Boolean(message.is_system);
        if (action === 'reset') {
            if (state === 'hidden') hidden = false;
            next = undefined;
        } else if (action === 'open') {
            if (state === 'hidden' || state === 'rollback') {
                if (state === 'hidden') hidden = false;
                next = 'opened';
            }
        } else if (state === 'hidden') {
            // SillyTavern открывает сообщение напрямую, меняя только is_system.
            if (!hidden) next = 'opened';
            else if (i >= processed) {
                hidden = false;
                next = 'rollback';
            }
        } else if (!hidden && state !== 'opened' && i < end) {
            hidden = true;
            next = 'hidden';
        }
        if (next !== state) {
            message.extra ??= {};
            if (next === undefined) delete message.extra[VISIBILITY_KEY];
            else message.extra[VISIBILITY_KEY] = next;
            changed = true;
        }
        if (hidden !== Boolean(message.is_system)) {
            message.is_system = hidden;
            toggled.set(i, hidden);
            changed = true;
        }
    }
    return { changed, toggled };
}

export const isOoc = (text) => /^\s*\(\(\s*ooc\b[\s\S]*\)\)\s*$/i.test(text);
export const stripOoc = (text) => String(text ?? '').replace(/\(\(\s*ooc\b[\s\S]*?\)\)/gi, '').trim();

// Саммари пользователя: длинное скрытое сообщение от пользователя.
export const isUserSummary = (m) => Boolean(m.is_user && m.is_system && String(m.mes ?? '').length >= 1200);

export function authorCorrection(message) {
    if (!message?.is_user || message.is_system) return '';
    const text = String(message.mes ?? '').trim();
    const explicit = /^\(\(\s*ooc\s*:?\s*(?:канон|уточнение автора)\s*:\s*([\s\S]+?)\s*\)\)$/iu;
    const bracketed = /^\[\s*(?:(?:канон|уточнение автора)\s*:\s*|(?:[\p{L}]+[\s,]+){0,3}напоминаю\s*,?\s*что\s+)([\s\S]+?)\s*\]$/iu;
    return (explicit.exec(text)?.[1] ?? bracketed.exec(text)?.[1] ?? '').trim();
}

export function withAuthorCorrections(memory, chat, from, to = chat.length) {
    const before = memory.sections.facts ?? '';
    const lines = new Set(before ? before.split('\n') : []);
    for (const message of chat.slice(from, to)) {
        const correction = authorCorrection(message);
        if (correction) lines.add(`- ${correction.replace(/\s+/g, ' ')}`);
    }
    const facts = [...lines].join('\n');
    return facts === before ? memory : { ...memory, sections: { ...memory.sections, facts } };
}

export function oocCandidates(chat, from, to) {
    const candidates = [];
    for (let id = from; id < to; id++) {
        const message = chat[id];
        if (!message?.is_user || message.is_system || authorCorrection(message)) continue;
        const text = String(message.mes ?? '').trim();
        const bracketed = /^\[([^\[\]]+)\]$/u.exec(text)?.[1];
        const parts = bracketed === undefined
            ? [...text.matchAll(/\(\(\s*ooc\b\s*:?\s*([\s\S]*?)\)\)/gi)].map((match) => match[1])
            : [bracketed];
        const note = parts.map((part) => part.trim())
            .filter((part) => part && !/^(?:таймскип(?=[\s:,.!?]|$)|(?:пауза|продолжай|перепиши)[.!\s]*$)/iu.test(part))
            .join('\n');
        if (note) candidates.push({ id, text: note });
    }
    return candidates;
}

export function withOocClarifications(memory, reply, candidates, to) {
    const sourceIds = new Set(candidates.map(({ id }) => id));
    const before = memory.sections.facts ?? '';
    const facts = before ? before.split('\n') : [];
    let clarifications = memory.clarifications;
    for (const note of reply.clarifications ?? []) {
        if (!sourceIds.has(note.source)) continue;
        // «Постоянное» дополняется, более поздняя поправка стоит ниже прежней.
        const fact = `- ${note.text}`;
        const old = clarifications.find((item) => item.text === note.text);
        const replaced = note.replaces && clarifications.some((item) => item.id === note.replaces);
        if (replaced || (old && note.permanent)) {
            clarifications = clarifications.filter((item) => item.id !== note.replaces && (!note.permanent || item !== old));
        }
        if (note.permanent && !facts.includes(fact)) facts.push(fact);
        else if (!note.permanent && !facts.includes(fact) && !clarifications.some((item) => item.text === note.text)) {
            const id = newId('u', [...memory.clarifications, ...clarifications]);
            clarifications = [...clarifications, { id, text: note.text, hits: 0, lastSeen: to }];
        }
    }
    const text = facts.join('\n');
    if (text === before && clarifications === memory.clarifications) return memory;
    return { ...memory, sections: { ...memory.sections, facts: text }, clarifications };
}

export function batchMessages(chat, from, to) {
    const out = [];
    for (let i = from; i < to && i < chat.length; i++) {
        const m = chat[i];
        if (!m || isUserSummary(m) || authorCorrection(m)) continue;
        const text = stripOoc(m.mes);
        if (!text) continue;
        out.push({ id: i, name: m.name, text });
    }
    return out;
}

// Макросы в тексте запроса: сама таверна их тут не подставляет.
export const fillNames = (text, char, user) => String(text).replace(/\{\{char\}\}/g, char || 'героя').replace(/\{\{user\}\}/g, user || 'героя');

export const formatMessages = (messages) => messages.map((m) => `[#${m.id}] ${m.name}:\n${m.text}`).join('\n\n');

export function formatMemory(memory, { forGame = false } = {}) {
    const parts = [];
    for (const [key, tag] of SECTIONS) {
        if (forGame && key === 'moments') continue;
        const text = memory.sections[key];
        if (text) parts.push(`<${tag}>\n${text}\n</${tag}>`);
    }
    if (memory.clarifications.length) parts.push(`<уточнения>\n${memory.clarifications.map((c) => `- ${c.text}`).join('\n')}\n</уточнения>`);
    return parts.join('\n');
}

const CONTINUITY = 'Сверяй пересказ героя с уже сыгранной сценой и фактами автора. При расхождении сохраняй подтверждённую версию. В цепочке связанных событий сохраняй порядок, даже если выкидываешь подробности. У сделки сохраняй, кто кому и что обещал, что дано взамен, сроки, неизвестные условия и что уже исполнено. Исполнение одной части сделки не закрывает остальные.';

const RULES = `Правила текста:
- Записи на английском: так короче. Всё по-английски, даже если раздел или карточка раньше были по-русски и даже если сообщение проще переписать как есть: текст сообщений не копировать, а пересказывать. Ни одной детали не терять. Имена всегда кириллицей, как в сообщениях, без транслита и без сокращений: «Анна», не «Anna» и не «А.». По-русски, как есть: имена, прозвища, названия мест, книг и организаций, заголовки записей, а также прямая речь, цитаты и мысли в «ёлочках» дословно. Ключи, строки карточек, вопросы и варианты ответов только по-русски.
- Длинное тире запрещено, вместо него двоеточие, запятая или дефис.
- Даты обязательны: в «сейчас», в «события», в «памятные_моменты», в записях архива. Если дата известна по блоку Info Box, бери её. В «сейчас» и в заголовках записей дата всегда с днём недели: если он не назван, а календарь обычный, посчитай по дате.
- Источник только сообщения. Ничего не додумывать. Но разделы «постоянное» и «уточнения» написаны автором и важнее сообщений: если сообщение им противоречит, верь им.
- Имена, фамилии, возраст и родство только если прямо названы в сообщениях. Неизвестное имя не придумывать: писать «отец {{char}}».
- Сообщения вида ((OOC ...)) и пересказы прошлого игнорировать. Если сцена переписана, верна последняя версия.
- Домыслы не записывать: «впервые», «единственный», «из уважения» только если это прямо сказано.
- ${CONTINUITY}
- Если автор прямо поправил прежнее уточнение, действует последняя авторская поправка.
- Внутри значений атрибутов нельзя ставить прямые кавычки, только «ёлочки».`;

// Вопросы задаёт только запрос памяти: в архиве, арке и анкетах им некуда идти.
const QUESTIONS = `- Деталь, которая противоречит другой, не записывать: задать вопрос. Текст вопроса одной короткой строкой, номера сообщений не нужны.
- Вопрос только о том, что вернётся в сюжете: где кто живёт, родство, имена, важные даты. Противоречие в мелочи (цвет, сколько раз) записать по последней версии без вопроса. Не повторять то, что уже есть в «уже_спрошено», даже другими словами.`;

// Анкеты читает сам автор, они остаются русскими.

// Норма каждого раздела. Раздел больше нормы модель возвращает сжатым целиком: память не растёт без конца.
export const SECTION_LIMITS = { now: 800, threads: 2500, secrets: 4000, met: 1500, relations: 1500, events: 4000, moments: 2000, items: 1200, personaFacts: 1500, botFacts: 1500 };

// Только для разделов памяти: архив не сжимается.
const MEMORY_SIZE = `- Норма разделов в символах: ${SECTIONS.filter(([k]) => SECTION_LIMITS[k]).map(([k, tag]) => `${tag} ${SECTION_LIMITS[k]}`).join(', ')}.`;

export function oversized(memory) {
    return SECTIONS.filter(([k]) => SECTION_LIMITS[k] && (memory.sections[k] ?? '').length > SECTION_LIMITS[k]).map(([k, tag]) => ({ key: k, tag, length: memory.sections[k].length, limit: SECTION_LIMITS[k] }));
}

function sizeNote(memory) {
    const over = oversized(memory);
    if (!over.length) return '';
    const heroNote = over.some(({ key }) => HERO_FACT_SECTIONS.has(key))
        ? ' Для фактов героев уплотни формулировки, сохрани верные важные факты и внеси подтверждённые изменения. Если важные сведения не помещаются в норму, сохрани их и верни обновлённый раздел целиком.'
        : '';
    return `Разделы больше нормы: ${over.map((x) => `${x.tag} (${x.length}, норма ${x.limit})`).join(', ')}. Каждый из них верни целиком в виде <раздел имя="...">текст</раздел>, сжатым до нормы и уже с новым из этой пачки: старое и мелкое короче, главное остаётся. Отдельные правки для этих разделов не присылай. Подробности из сообщений остаются в архиве.${heroNote}\n\n`;
}

const heroBlock = (info = []) => {
    const text = info.filter((h) => h.description).map((h) => `${h.name}:\n${h.description}`).join('\n\n');
    return text ? `<анкеты_героев>\n${text}\n</анкеты_героев>\n\n` : '';
};

const HERO_FACT_RULES = `- Факты героев: одна строка на факт, с дефисом и именем или известным псевдонимом. Добавляй подтверждённое новое об имени, внешности, возрасте (с датой), семье, работе, доме или прошлом, даже если герой впервые рассказал о прошлом сам.
- Сверь факт с анкетой героя, справкой и текущими разделами фактов. Пропусти уже известное для того же периода, даже если оно снова прозвучало в игре другими словами. Например, если псевдоним и шрам уже описаны в анкете, а в сцене раскрыли имя, запиши только имя. Из анкет и справки сами по себе эти разделы не пополняй.
- Сохраняй устойчивые привычки, речь, реакции, страхи и предпочтения, а также способности и их ограничения. Достаточно одного явного подтверждения. Из случайного жеста, одежды, блюда или настроения привычку не выводи. Частные случаи и мелочи остаются в архиве.
- Новое добавляй, устаревшее уточняй или заменяй, опровергнутое убирай. В правке цитируй полную старую строку. Настоящее имя допиши к используемому псевдониму. При смене положения старое оставляй отдельно только как значимый факт о прошлом. При сжатии сохраняй идентичность, семью, важное прошлое, актуальное положение и характерные привычки.
- Скрытую биографию держи в секретах. Если её узнал хотя бы один другой герой, обнови, кто знает и кто ещё нет, и добавь подтверждённый факт, если его нет в анкете, справке или фактах.`;

export function promptPartOne(memory, messages, heroes, heroInfo = [], candidates = []) {
    const ooc = candidates.length ? `<реплики_автора_вне_игры>\n${formatMessages(candidates.map(({ id, text }) => ({
        id, name: 'Автор', text: text.replace(/</g, '&lt;'),
    })))}\n</реплики_автора_вне_игры>\n\n` : '';
    const oocInstruction = ooc ? '\n\nИз реплик_автора_вне_игры бери только подтверждённые поправки. Сошлись на сообщении, запиши короткий факт по-русски и привяжи его к эпизоду. Канон о прошлом и устойчивые факты помечай постоянно="да", временные обстоятельства — "нет". При замене прежнего уточнения укажи его номер в «заменяет». Технические реплики, просьбы о стиле и варианты сюжета пропусти.' : '';
    const persona = heroInfo.find((h) => h.role === 'persona');
    const bots = heroInfo.filter((h) => h.role === 'bot').map((h) => h.name);
    const factOwners = [
        persona && `В факты_персоны: ${persona.name}.`,
        bots.length && `В факты_бота: ${bots.join(', ')}.`,
    ].filter(Boolean).join(' ');
    const list = memory.cards.map((c) => `- ${c.name}${c.type === 'lore' ? ' (лор)' : ''}${c.locked ? ' (не менять)' : ''}: ${c.line || ''}`).join('\n') || 'нет';
    const clar = memory.clarifications.map((c) => `- [${c.id}] ${c.text}`).join('\n') || 'нет';
    const asked = memory.questions.length ? `<уже_спрошено>\n${memory.questions.map((q) => `- ${q.text}`).join('\n')}\n</уже_спрошено>\n\n` : '';
    const lore = memory.cards.filter((c) => c.lore).map((c) => `${c.name}: ${c.lore}`).join('\n\n');
    const loreBlock = lore ? `<справка_автора>\n${lore}\n</справка_автора>\n\n` : '';
    // Полный текст карточек тех, кто есть в пачке: иначе при обновлении старые детали потеряются.
    const inBatch = mentionedCards(memory.cards, messages.map((m) => m.text).join('\n')).filter((c) => c.text && c.text !== c.lore);
    const overSize = sizeNote(memory);
    // Суть пишется один раз, по описанию: только тем, у кого её нет и есть описание.
    const needEssence = heroInfo.filter((h) => h.description && !memory.essence?.[h.name]).map((h) => h.name);
    const fullBlock = inBatch.length ? `<карточки_полностью>\n${inBatch.map((c) => `${c.name}: ${c.text}`).join('\n\n')}\n</карточки_полностью>\n\n` : '';
    return {
        system: `Ты ведёшь память длинной ролевой игры. Главные герои: ${heroes.join(', ')}. Карточки на них не создавать. ${factOwners}\n\n${RULES}\n${QUESTIONS}\n${MEMORY_SIZE}${oocInstruction}\n\nСверяй нити и полные карточки с «Постоянным», уточнениями и авторскими поправками. Исправляй только противоречащий фрагмент, сохраняя актуальное. Если поправка решает лишь часть вопроса, сохрани незакрытую часть нити.\n\nРазделы:\n- сейчас: дата, день недели, место, текущая ситуация.\n- незакрытые_нити: нерешённые обещания, планы, договорённости и вопросы. То, что уже есть в разделе секреты, сюда не писать. Убирай нить, если она решилась или стала невозможной. Прошедшее время и пропуск времени сами нить не закрывают.\n- секреты: одна строка на сюжетно важную тайну: кто, от кого и что скрывает, кто уже знает. Убирай только после раскрытия всем, от кого скрывали. Если узнал кто-то один, строку не убирать: обнови, кто знает. Время и пропуск времени тайну не раскрывают. Обычные открытия идут в события, тайны NPC — в их карточки.\n- кто_с_кем_встречался: только личные встречи: первая встреча и встречи, после которых что-то изменилось. Одна строка на встречу, время без минут. Повторные встречи без перемен не перечислять.\n- отношения: текущее состояние пар. Закрытое одной строкой.\n- события: связный рассказ по периодам, не обрывки и не цитаты. Чем старее, тем короче. Текущая арка по дням.\n- памятные_моменты: только поворотные моменты и слова, которые вернутся в сюжете, не больше трёх за день. Хронологию сюда не писать, она в событиях. Законченные предложения с датой: что случилось и чем важно. Голые цитаты и наборы слов запрещены.\n- вещи: предметы, важные для героев (книга, игрушка, письмо, ключ): у кого или где лежит сейчас и с какого сообщения. Каждая передача вещи меняет запись. Пустяки, которые больше не всплывут, не записывать.\n\n${HERO_FACT_RULES}\n\nАрка: законченный крупный этап истории: таймскип, завершённый квест или конфликт, закрытая линия. Отдельная сцена или день аркой не считается.\n\nКарточка NPC отвечает на вопрос «кто это»: связь с героями, занятие, жильё, внешность, характер, речь. Для места — где оно, как выглядит, чем важно. События, хронологию и сцены в карточку не писать. Речь описывай своими словами: без цитат, присказок и примеров, включая строку и правки. Обновляй устойчивые свойства и положение на сейчас, без сравнений с прошлым: ${FORBIDDEN.join(', ')}. Старое остаётся в архиве. Существующую карточку обновляй точечными правками.\n\nЛор: подтверждённое повторно применимое правило мира, способ действия или свойство предмета, которого ещё нет в памяти. Слухи, биографию и разовые события пропусти. Одна тема, уникальное короткое название, 2–3 коротких предложения и специфические ключи для поиска в сцене. При уточнении обнови прежнюю карточку и при необходимости её строку. Связи и год рождения пропусти.\n\nВ <было> и <убрать> копируй текст дословно, обычно одну строку. Текст карточки правь и удаляй только по полному тексту из карточки_полностью.\n\nЗадавай вопросы также о важных расхождениях по вещам и о встречах, которых нет в памяти. Предлагай варианты ответа.\n\nИмена и родство бери из справки автора. Справка и анкеты могут описывать более поздний период. Сверяй внешность и возраст с датой сюжета, возраст считай по дате рождения из анкет. Поздние сведения не переноси в ранние сцены.\n\nВ карточке указывай год рождения в атрибуте «рождение», без возраста в тексте. При необходимости считай год по названному возрасту и дате сюжета.${needEssence.length ? `\n\nСуть по-русски для: ${needEssence.join(', ')}. ${ESSENCE}` : ''}`,
        user: `${heroBlock(heroInfo)}${loreBlock}${fullBlock}<память>\n${formatMemory(memory) || 'пусто'}\n</память>\n\n<карточки>\n${list}\n</карточки>\n\n<уточнения_с_номерами>\n${clar}\n</уточнения_с_номерами>\n\n${asked}${ooc}<новые_сообщения>\n${formatMessages(messages)}\n</новые_сообщения>\n\n${overSize}Верни только изменения, строго в этом виде:\n<раздел имя="сейчас">новый текст раздела «сейчас» целиком</раздел>\n<дополнить раздел="события">новый текст в конец раздела</дополнить>\n<правка раздел="вещи"><было>точная копия куска</было><стало>новый текст</стало></правка>\n<убрать раздел="незакрытые_нити">точная копия куска</убрать>\n<дополнить раздел="факты_персоны">- Имя героя: новый факт</дополнить>\n<правка раздел="факты_бота"><было>точная копия старой строки</было><стало>обновлённая строка</стало></правка>\n<дополнить карточка="Имя">новый текст в конец карточки</дополнить>\n<правка карточка="Имя"><было>точная копия куска</было><стало>новый текст</стало></правка>\n<убрать карточка="Имя">точная копия куска</убрать>\n<поля карточка="Имя" строка="новая строка" ключи="только новые ключи" связи="все связи" рождение="год"/> (только изменившиеся атрибуты)\nНовая карточка, только если такой ещё нет:\n<карточка имя="Имя" тип="персонаж или место или лор" строка="главное одной строкой, без возраста" связи="Имя, Имя" ключи="всё, чем его зовут и называют в тексте: имена, прозвища, родство, должность; сколько угодно, через запятую; ключи NPC и мест: одно или два слова; ключи лора: до трёх слов" рождение="год">описание</карточка>\n<вопрос текст="Дверь красная или синяя?"><вариант факт="Дверь красная">красная</вариант><вариант факт="Дверь синяя">синяя</вариант></вопрос>\n<нужно номер="номер уточнения, которое снова понадобилось"/>\n<арка конец="да или нет" имя="Название арки" сообщение="номер последнего сообщения закончившейся арки"/>${needEssence.length ? `\n<суть имя="Имя">одно предложение по-русски</суть> (только для: ${needEssence.join(', ')})` : ''}${ooc ? `\n<уточнение сообщение="номер сообщения автора" постоянно="да или нет" заменяет="номер прежнего уточнения, если есть">короткий подтверждённый факт</уточнение>` : ''}\n<конец/>\n\nЯзык: английский, имена кириллицей${needEssence.length ? ', суть по-русски' : ''}.\nОтвет обязан заканчиваться строкой <конец/>.`,
    };
}

const authorFacts = (memory) => {
    const facts = [memory.sections.facts, ...memory.clarifications.map((c) => `- ${c.text}`)].filter(Boolean).join('\n');
    return facts ? `<факты_автора>\n${facts}\n</факты_автора>\n\n` : '';
};

export function promptPartTwo(memory, messages, heroInfo = []) {
    const last = memory.archive.slice(-3).map((a) => `- ${a.head}`).join('\n') || 'нет';
    return {
        system: `Ты ведёшь архив длинной ролевой игры: записи по сценам.\n\n${RULES.replace(' Ни одной детали не терять.', '')}\n\nКаждая запись: дата и место, затем что произошло по порядку, своими словами по-английски. Текст сообщений целиком не копировать. Одна запись на одну сцену. Возраст героев считай по дате рождения из анкет и фактов автора. Факты автора важнее сообщений. Сохраняй изменения в отношениях, решения, обещания, мысли и чувства героя, имена второстепенных людей, вещи и бытовые детали, которые могут пригодиться позже. Ключевые реплики цитируй дословно. Остальные реплики передавай кратко, повторы и последовательности мелких действий объединяй в одно предложение. Распредели объём между всеми сценами до того, как начнёшь писать.`,
        user: `${heroBlock(heroInfo)}${authorFacts(memory)}<последние_записи>\n${last}\n</последние_записи>\n\n<новые_сообщения>\n${formatMessages(messages)}\n</новые_сообщения>\n\nВерни строго в этом виде:\n<запись заголовок="дата (день недели), место, время суток" ключи="русские слова для поиска: люди, места, вещи, события; каждый ключ одно или два слова">текст</запись>\n<конец/>\n\nВесь ответ со всеми сценами, заголовками, ключами и тегами должен уместиться в 15000 символов. Ответ обязан заканчиваться строкой <конец/>.`,
    };
}

// Автообновление не трогает последний ответ ИИ: его ещё могут свайпнуть.
export function autoEnd(chat) {
    const last = chat.at(-1);
    return last && !last.is_user && !last.is_system ? chat.length - 1 : chat.length;
}

// Каждый блок разбирается отдельно: пропущенный тег не может захватить соседний блок.
const BLOCK_TAGS = 'дополнить|суть|раздел|карточка|запись|убрать|уточнение';
const EMPTY_TAGS = 'поля|нужно|арка';
const REPLY_TAG = String.raw`<\/?(?:${BLOCK_TAGS}|${EMPTY_TAGS}|правка|было|стало|вопрос|вариант|конец)(?=[\s/>]|$)`;
const BODY = String.raw`(?:(?!${REPLY_TAG})[\s\S])*?`;
const EDIT = String.raw`<правка\s+([^>]*)>\s*<было>(${BODY})</было>\s*<стало>(${BODY})</стало>\s*</правка>`;
const QUESTION = String.raw`<вопрос\s[^>]*>${BODY}(?:<вариант\s*[^>]*>${BODY}</вариант>${BODY})*</вопрос>`;
const WHOLE = new RegExp(String.raw`${EDIT}|${QUESTION}|<(?<tag>${BLOCK_TAGS})\s[^>]*>${BODY}</\k<tag>>|<(?:${EMPTY_TAGS})\s[^>]*/>`, 'g');
const END = /<конец\s*\/>/;

function brokenBlocks(text) {
    const leftovers = text.replace(WHOLE, '\n').replace(END, '\n');
    const start = leftovers.search(new RegExp(REPLY_TAG));
    return start === -1 ? '' : leftovers.slice(start).trim();
}

export function isComplete(text) {
    const reply = String(text ?? '');
    return END.test(reply) && !brokenBlocks(reply);
}

// Для локального ремонта нужен один повреждённый блок с известным содержимым.
const REPAIR_OPEN = new RegExp(String.raw`^<(${BLOCK_TAGS}|правка|вопрос)\s+([^>]+)>`);
const MODIFICATION_OPEN = new RegExp(String.raw`<(?:${BLOCK_TAGS}|${EMPTY_TAGS}|правка|вопрос)(?=[\s/>])`);
const repairText = (text) => text.replace(new RegExp(`${REPLY_TAG}[^>]*>`, 'g'), '').replace(/\s+/g, ' ').trim();

export function replyRepair(reply) {
    if (!END.test(reply)) return null;
    const gaps = [];
    let end = 0;
    for (const match of reply.matchAll(new RegExp(`${WHOLE.source}|${END.source}|$`, 'g'))) {
        const gap = reply.slice(end, match.index);
        const start = gap.search(new RegExp(REPLY_TAG));
        if (start !== -1) gaps.push({ from: end + start, to: match.index, fragment: gap.slice(start).trimEnd() });
        end = match.index + match[0].length;
    }
    if (gaps.length !== 1) return null;
    const { from, to, fragment } = gaps[0];
    const opening = REPAIR_OPEN.exec(fragment);
    if (!opening || opening[2].trimEnd().endsWith('/') || MODIFICATION_OPEN.test(fragment.slice(opening[0].length))) return null;
    const body = repairText(fragment);
    if (!body) return null;

    return {
        prompt: {
            system: 'Исправь только теги одного блока. Сохрани имя тега, атрибуты, текст и порядок слов. Верни один блок и <конец/>.',
            user: fragment,
        },
        complete(replacement) {
            if (!isComplete(replacement)) return null;
            const blocks = replacement.match(WHOLE) ?? [];
            if (blocks.length !== 1 || !blocks[0].startsWith(opening[0]) || repairText(blocks[0]) !== body) return null;
            const merged = `${reply.slice(0, from)}${blocks[0]}\n${reply.slice(to)}`;
            return isComplete(merged) ? merged : null;
        },
    };
}

// Точки отката. Архив и убранное только дополняются, поэтому в точке лежит их длина, а сами они общие.
// Старые файлы могут содержать снимки и отметки анкет. В точки памяти их не копируем.
const POINT_SKIP = ['archive', 'dropped', 'snapshots', 'hiddenRanges', 'inFlight', 'id', 'chat', 'heroLabels', 'heroArchiveAt', 'essence'];
export const POINT_LIMIT = 20;

export const emptyPoints = () => ({ archive: [], dropped: [], points: [], at: -1 });

export function pointOf(memory) {
    const point = { at: new Date().toISOString(), archiveLen: memory.archive.length, droppedLen: memory.dropped?.length ?? 0, head: memory.archive.at(-1)?.head ?? '' };
    point.state = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(memory).filter(([k]) => !POINT_SKIP.includes(k)))));
    return point;
}

// Подпись точки («Арка») остаётся при перезаписи.
const repoint = (old, memory) => ({ ...pointOf(memory), ...(old?.label ? { label: old.label } : {}) });

// Правка после обработки попадает в её же точку, а не становится новой.
export function refreshPoint(store, memory) {
    if (store.at < 0) return store;
    store.points[store.at] = repoint(store.points[store.at], memory);
    store.archive = [...memory.archive];
    store.dropped = [...(memory.dropped ?? [])];
    return store;
}

const keepTail = (list, tail) => [...list, ...tail.slice(list.length)];

export function addPoint(store, memory, limit = POINT_LIMIT) {
    store.points = store.points.slice(0, store.at + 1);
    store.points.push(pointOf(memory));
    store.points = store.points.slice(-limit);
    store.at = store.points.length - 1;
    store.archive = [...memory.archive];
    store.dropped = [...(memory.dropped ?? [])];
    return store;
}

// Текущее сохраняется на своё место, поэтому вернуться вперёд можно с правками.
export function rollTo(store, memory, i) {
    if (!store.points[i] || i === store.at) return memory;
    if (store.points[store.at]) store.points[store.at] = repoint(store.points[store.at], memory);
    store.archive = keepTail(memory.archive, store.archive);
    store.dropped = keepTail(memory.dropped ?? [], store.dropped);
    const point = store.points[i];
    store.at = i;
    const restored = { ...memory, ...JSON.parse(JSON.stringify(point.state)), archive: store.archive.slice(0, point.archiveLen), dropped: store.dropped.slice(0, point.droppedLen), inFlight: null };
    // В старых точках уточнений нет: остаются те, что были к этому сообщению.
    if (!point.state.clarifications) {
        const limit = (point.state.processed?.idx ?? -1) + 1;
        restored.clarifications = memory.clarifications.filter((c) => (c.lastSeen ?? 0) <= limit);
    }
    return restored;
}

const attr = (raw, name) => {
    const m = new RegExp(`${name}\\s*=\\s*"([^"]*)"`).exec(raw ?? '');
    return m ? cleanDash(m[1]) : '';
};

function matchAll(text, re) {
    return [...String(text).matchAll(re)];
}

// Модель иногда ошибается в имени раздела («кто_с_семи_встречался»): берётся ближайшее, если ошибка в паре букв.
function editDistance(a, b) {
    const d = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
        let prev = d[0];
        d[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const keep = d[j];
            d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
            prev = keep;
        }
    }
    return d[b.length];
}

export function sectionByTag(name) {
    const tag = String(name ?? '').trim().toLowerCase().replace(/\s+/g, '_');
    if (!tag) return undefined;
    const exact = SECTIONS.find(([, t]) => t === tag);
    if (exact) return exact;
    const [best, dist] = SECTIONS.map((def) => [def, editDistance(tag, def[1])]).sort((a, b) => a[1] - b[1])[0];
    return dist <= Math.max(2, Math.floor(best[1].length / 5)) ? best : undefined;
}

export function parsePartOne(text) {
    const out = { sections: {}, cards: [], edits: [], questions: [], used: [], arc: null, essence: parseEssence(text) };
    for (const m of matchAll(text, /<уточнение\s+([^>]*)>([\s\S]*?)<\/уточнение>/g)) {
        const source = attr(m[1], 'сообщение');
        const note = cleanDash(m[2]).replace(/\s+/g, ' ');
        if (!/^\d+$/.test(source) || !note) continue;
        (out.clarifications ??= []).push({ source: Number(source), text: note, permanent: attr(m[1], 'постоянно') === 'да', replaces: attr(m[1], 'заменяет') });
    }
    const target = (raw) => {
        const name = attr(raw, 'карточка');
        if (name) return { card: name };
        const key = sectionByTag(attr(raw, 'раздел'))?.[0];
        return key ? { section: key } : null;
    };
    const edit = (raw, fields) => { const t = target(raw); if (t) out.edits.push({ ...t, ...fields }); };
    for (const m of matchAll(text, new RegExp(EDIT, 'g'))) edit(m[1], { was: cleanDash(m[2]), now: cleanDash(m[3]) });
    for (const m of matchAll(text, /<убрать\s+([^>]*)>([\s\S]*?)<\/убрать>/g)) edit(m[1], { was: cleanDash(m[2]), now: '' });
    for (const m of matchAll(text, /<дополнить\s+([^>]*)>([\s\S]*?)<\/дополнить>/g)) edit(m[1], { add: cleanDash(m[2]) });
    for (const m of matchAll(text, /<поля\s+([^>]*)\/>/g)) {
        const name = attr(m[1], 'карточка');
        if (name) out.edits.push({ card: name, fields: { line: attr(m[1], 'строка'), keys: attr(m[1], 'ключи').split(','), links: attr(m[1], 'связи').split(',').map((x) => x.trim()).filter(Boolean), born: Number(attr(m[1], 'рождение')) || null } });
    }
    for (const m of matchAll(text, /<раздел\s+имя="([^"]+)"\s*>([\s\S]*?)<\/раздел>/g)) {
        const def = sectionByTag(m[1]);
        if (def) out.sections[def[0]] = cleanDash(m[2]);
    }
    for (const m of matchAll(text, /<карточка\s+([^>]*)>([\s\S]*?)<\/карточка>/g)) {
        const name = attr(m[1], 'имя');
        if (!name) continue;
        const tag = norm(attr(m[1], 'тип'));
        const type = tag === 'лор' || tag === 'lore' ? 'lore' : tag === 'место' || tag === 'place' ? 'place' : 'person';
        const keys = attr(m[1], 'ключи').split(',');
        out.cards.push({
            name,
            type,
            line: attr(m[1], 'строка'),
            links: type === 'lore' ? [] : attr(m[1], 'связи').split(',').map((s) => s.trim()).filter(Boolean),
            keys: type === 'lore' ? cleanLoreKeys(keys) : cleanKeys(keys),
            text: cleanDash(m[2]),
            born: type === 'lore' ? null : Number(attr(m[1], 'рождение')) || null,
        });
    }
    for (const m of matchAll(text, /<вопрос\s+([^>]*)>([\s\S]*?)<\/вопрос>/g)) {
        const options = matchAll(m[2], /<вариант\s*([^>]*)>([\s\S]*?)<\/вариант>/g).map((o) => {
            const label = cleanDash(o[2]);
            return { label, fact: attr(o[1], 'факт') || label };
        });
        const q = attr(m[1], 'текст');
        if (q && options.length) out.questions.push({ text: q, options });
    }
    for (const m of matchAll(text, /<нужно\s+([^>]*)\/>/g)) {
        const id = attr(m[1], 'номер');
        if (id) out.used.push(id);
    }
    const arc = /<арка\s+([^>]*)\/>/.exec(text);
    if (arc) out.arc = { ended: attr(arc[1], 'конец').startsWith('да'), name: attr(arc[1], 'имя'), lastMessage: Number(attr(arc[1], 'сообщение')) || null };
    return out;
}

export function parsePartTwo(text) {
    return matchAll(text, /<запись\s+([^>]*)>([\s\S]*?)<\/запись>/g)
        .map((m) => ({ head: attr(m[1], 'заголовок'), keys: cleanKeys(attr(m[1], 'ключи').split(',')), text: cleanDash(m[2]) }))
        .filter((e) => e.text);
}

const newId = (prefix, list) => {
    let n = list.length + 1;
    while (list.some((x) => x.id === `${prefix}${n}`)) n++;
    return `${prefix}${n}`;
};

const norm = (s) => String(s).toLowerCase().replace(/ё/g, 'е').trim();

// Один человек, даже если имя записано по-разному: «Анна (Аня) Иванова» и «Аня Иванова».
export function sameName(a, b) {
    const words = (s) => norm(s).replace(/[()«»"]/g, ' ').split(/\s+/).filter(Boolean);
    const x = words(a), y = words(b);
    // Общей фамилии мало: это может быть семья.
    const [small, big] = x.length <= y.length ? [x, y] : [y, x];
    if (small.length && small.every((w) => big.includes(w))) return true;
    return x.length >= 3 && y.length >= 3 && x[0] === y[0] && x[1] === y[1];
}

// Импорт из лорбука, без запроса к модели. Текст записи хранится нетронутым как справка.
export function importLore(memory, entries, heroes, world = '') {
    const out = { added: [], updated: [], skipped: [] };
    const heroNames = heroes.map(norm);
    for (const e of entries) {
        const content = cleanDash(e.content);
        if (e.disable || !content) continue;
        const first = content.split(/[.\n]/)[0].trim();
        // Первая строка годится в имя, только если похожа на имя: без двоеточия, кавычек и макросов (записи-диалоги).
        const nameLike = first.split(/\s+/).length <= 5 && first.length <= 50 && !/[:"«»{}*]/.test(first);
        const name = nameLike ? first : cleanDash(e.comment || e.key?.[0] || first.slice(0, 40));
        if (heroNames.some((h) => norm(name) === h || norm(name).startsWith(`${h} `))) {
            out.skipped.push(name);
            continue;
        }
        const line = content.length > 120 ? `${content.slice(0, 120).replace(/\s+\S*$/, '')}...` : content;
        const found = findCard(memory.cards, name);
        const source = world ? { world, uid: e.uid } : undefined;
        const keys = (e.key ?? []).filter((k) => k && !k.startsWith('/'));
        if (found) {
            Object.assign(found, { name, lore: content, line: found.line || line, source, keys: [...new Set([...(found.keys ?? []), ...keys])] });
            out.updated.push(name);
        } else {
            memory.cards.push({ id: newId('c', memory.cards), name, type: 'person', line, links: [], text: content, lore: content, source, keys, always: false, locked: false, proposed: null });
            out.added.push(name);
        }
    }
    return out;
}

// Память отстала от чата (проход не закончен): автообновление ждёт кнопки.
// Пачка 0: обработка только по кнопке, отставание считается нормой.
export const isBehind = (total, done, settings) => Boolean(settings.batchGame) && total - done > Math.max(settings.batchGame, settings.batchPass);

// Незаконченная пачка доделывается в прежних границах: готовый первый запрос не пропадает.
// Кусок короче неё (выбран руками) идёт как выбран.
export function resumeEnd(inFlight, from, to) {
    if (!inFlight?.one || inFlight.from !== from) return to;
    return inFlight.to > from && inFlight.to <= to ? inFlight.to : to;
}

// Сброс возвращает чат к виду до расширения: память пустая, скрытое открывает index.js.
export function resetMemory(memory) {
    const fresh = emptyMemory(memory.id);
    fresh.chat = memory.chat;
    return fresh;
}

// Строка, которую модель убрала из раздела, не пропадает: она остаётся в поиске и в панели, но не в каждом запросе.
const GUARDED = new Set(['threads', 'secrets', 'met', 'relations', 'moments', 'items']);

function keepDropped(memory, key, text, to, always = false) {
    if (!always && !GUARDED.has(key)) return;
    memory.dropped ??= [];
    const known = new Set(memory.dropped.map((d) => d.text));
    // Модель нумерует пункты заново: номер не считается изменением.
    const bare = (raw) => raw.replace(/^\s*(?:-|\d+[.)])\s*/, '').trim();
    const kept = new Set(String(text).split('\n').map(bare));
    for (const raw of String(memory.sections[key] ?? '').split('\n')) {
        const line = bare(raw);
        if (line.length < 4 || kept.has(line) || known.has(line)) continue;
        known.add(line);
        memory.dropped.push({ id: newId('d', memory.dropped), section: key, text: line, to });
    }
}

// Записи архива режутся на абзацы: искать и вставлять можно только нужное.
export function splitPieces(text, size = 700) {
    const pieces = [];
    let current = '';
    const flush = () => { if (current.trim()) pieces.push(current.trim()); current = ''; };
    for (const para of String(text).split(/\n+/)) {
        for (const sentence of para.length > size ? para.split(/(?<=[.!?…])\s+/) : [para]) {
            if (current && current.length + sentence.length > size) flush();
            current += `${current ? ' ' : ''}${sentence}`;
        }
        if (current.length > size / 2) flush();
    }
    flush();
    return pieces;
}

export function searchPieces(memory) {
    const out = [];
    const add = (owner, head, text, from, keys = []) => splitPieces(text).forEach((piece, n) => out.push({ id: `${owner}~${n}`, owner, n, head, text: piece, from, keys }));
    memory.archive.forEach((a) => add(a.id, a.head, a.text, a.from, a.keys));
    (memory.dropped ?? []).forEach((d) => add(d.id, 'Убрано', d.text, d.to));
    const seen = new Set(out.map((piece) => piece.text));
    for (const raw of (memory.sections?.moments ?? '').split('\n')) {
        const text = raw.replace(/^\s*[-–—]\s*/, '').trim();
        if (!text || seen.has(text)) continue;
        seen.add(text);
        add(`m-${hash(text)}`, 'Памятный момент', text, memory.processed?.idx ?? 0);
    }
    return out;
}

function mergePieces(list) {
    const groups = new Map();
    for (const a of list) {
        const key = a.owner ?? a.id;
        if (!groups.has(key)) groups.set(key, { head: a.head, parts: [] });
        groups.get(key).parts.push(a);
    }
    return [...groups.values()].map((g) => `[${g.head}] ${g.parts.sort((x, y) => (x.n ?? 0) - (y.n ?? 0)).map((x) => x.text).join(' [...] ')}`);
}

// Применяет обе части ответа. Возвращает сводку изменений для окна.
// Замена куска: дословно, при несовпадении с точностью до пробелов. null, если куска нет.
export function patchText(base, was, now) {
    let at = base.indexOf(was);
    let len = was.length;
    if (at < 0) {
        const words = was.split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        const m = words.length ? new RegExp(words.join('\\s+')).exec(base) : null;
        if (!m) return null;
        at = m.index;
        len = m[0].length;
    }
    const out = base.slice(0, at) + now + base.slice(at + len);
    // От убранной строки не остаётся пустого пункта.
    return now ? out : out.split('\n').filter((l) => !/^\s*-\s*$/.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function applyEdit(base, e, onMiss) {
    if (e.add) return base.includes(e.add) ? base : [base, e.add].filter(Boolean).join('\n');
    if (!e.was) return base;
    const out = patchText(base, e.was, e.now);
    if (out !== null) return out;
    // Новое не теряется, даже если кусок не нашёлся.
    onMiss(e.was);
    return e.now && !base.includes(e.now) ? [base, e.now].filter(Boolean).join('\n') : base;
}

function applyHeroFactEdit(base, edit, onMiss) {
    if (edit.add) {
        return [...new Set([base, edit.add].filter(Boolean).flatMap((text) => text.split('\n')))].join('\n');
    }
    if (!edit.was) return base;
    const result = patchText(base, edit.was, edit.now);
    if (result !== null) return result;
    onMiss(edit.was);
    return base;
}

const CARD_SENTENCE = /(?:«[^»]*»|“[^”]*”|"[^"\n]*"|[^.!?…\n])+[.!?…]*/g;
const CARD_SPEECH_LABEL = /^\s*(?:[-–—]\s*)?(?:[\p{L}'’-]+\s+){0,5}(?:присказк[аи]|поговорк[аи]|любимая фраза|любимые фразы|примеры? (?:речи|реплик)|цитат[аы]|реплик[аи]|sayings?|catchphrases?|speech samples?|example (?:lines?|dialogue)|quotes?)(?!\p{L})[^.!?…\n]*[:«“"]/iu;
const CARD_DIALOGUE = /^\s*(?:[-–—]\s*|(?:[\p{L}'’-]+\s+){0,5}(?:говорит|сказал[аи]?|говорил[аи]?|спросил[аи]?|ответил[аи]?|says?|said|asked|replied)\s*[, :]\s*)[«“"]/iu;

function cardFacts(text) {
    return String(text ?? '').replace(CARD_SENTENCE, (sentence) =>
        CARD_SPEECH_LABEL.test(sentence) || CARD_DIALOGUE.test(sentence) ? '' : sentence).trim();
}

function findCard(cards, name) {
    return cards.find((card) => norm(card.name) === norm(name))
        ?? cards.find((card) => card.type !== 'lore' && sameName(card.name, name));
}

// Правки превращаются в обычный результат: полный текст разделов и карточек.
function resolveEdits(memory, one, summary) {
    const sections = { ...one.sections };
    delete sections.facts;
    const cards = one.cards.map((card) => ({ ...card, text: cardFacts(card.text), line: cardFacts(card.line) }))
        .filter((card) => card.text);
    const miss = (x) => summary.notApplied.push(x);
    for (const key of HERO_FACT_SECTIONS) {
        if (!Object.hasOwn(sections, key)) continue;
        const previous = memory.sections[key] ?? '';
        if (sections[key] === previous) {
            delete sections[key];
        } else if (!sections[key] || previous.length <= SECTION_LIMITS[key]) {
            miss(SECTIONS.find(([k]) => k === key)[2]);
            delete sections[key];
        }
    }
    for (const e of one.edits ?? []) {
        if (e.section === 'facts') continue;
        if (e.section) {
            const base = sections[e.section] ?? memory.sections[e.section] ?? '';
            const apply = HERO_FACT_SECTIONS.has(e.section) ? applyHeroFactEdit : applyEdit;
            sections[e.section] = apply(base, e, miss);
            continue;
        }
        const text = e.add || e.now;
        const facts = cardFacts(text);
        if (text && !facts) continue;
        let c = findCard(cards, e.card);
        if (!c) {
            const old = findCard(memory.cards, e.card);
            c = { name: old?.name ?? e.card, type: old?.type ?? 'person', line: '', links: [], keys: [], text: old?.text ?? '', born: null };
            cards.push(c);
        }
        if (e.fields) {
            c.line = cardFacts(e.fields.line) || c.line;
            const keys = c.type === 'lore' ? cleanLoreKeys(e.fields.keys) : cleanKeys(e.fields.keys);
            c.keys = [...c.keys, ...keys];
            if (c.type !== 'lore') {
                c.links = e.fields.links.length ? e.fields.links : c.links;
                c.born = e.fields.born || c.born;
            }
        } else c.text = applyEdit(c.text, { ...e, [e.add ? 'add' : 'now']: facts }, miss);
    }
    return { sections, cards };
}

export function applyResult(memory, one, two, { from, to, heroes, settings }) {
    const summary = { sections: [], cardsNew: [], cardsUpdated: [], proposed: [], archive: 0, questions: 0, promoted: [], forgotten: [], notApplied: [], essence: [] };
    const heroNames = heroes.map(norm);
    const was = { sections: { ...memory.sections }, cards: new Map(memory.cards.map((c) => [c.id, c.text ?? ''])), archive: memory.archive.length };
    const resolved = resolveEdits(memory, one, summary);
    for (const [key, text] of Object.entries(resolved.sections)) {
        if (HERO_FACT_SECTIONS.has(key) && text === (memory.sections[key] ?? '')) continue;
        keepDropped(memory, key, text, to);
        memory.sections[key] = text;
        summary.sections.push(key);
    }
    for (const c of resolved.cards) {
        if (c.type !== 'lore' && heroNames.some((h) => norm(c.name) === h || norm(c.name).startsWith(`${h} `))) continue;
        const found = c.type === 'lore'
            ? memory.cards.find((x) => norm(x.name) === norm(c.name))
            : findCard(memory.cards, c.name);
        if (found && (found.type === 'lore') !== (c.type === 'lore')) {
            summary.notApplied.push(c.name);
            continue;
        }
        if (!found) {
            memory.cards.push({ id: newId('c', memory.cards), always: false, locked: false, proposed: null, ...c });
            summary.cardsNew.push(c.name);
        } else if (found.locked) {
            found.proposed = { text: c.text, line: c.line };
            summary.proposed.push(found.name);
        } else {
            if (found.text && found.text !== c.text) found.versions = [...(found.versions ?? []), { text: found.text, to }].slice(-5);
            found.keys = [...new Set([...(found.keys ?? []), ...(c.keys ?? [])])];
            delete found.ru;
            Object.assign(found, { text: c.text, line: c.line || found.line, links: c.links.length ? c.links : found.links, type: c.type, born: c.born || found.born });
            summary.cardsUpdated.push(found.name);
        }
    }
    for (const q of one.questions) {
        if (memory.questions.some((x) => sameQuestion(x.text, q.text))) continue;
        memory.questions.push({ id: newId('q', memory.questions), ...q });
        summary.questions++;
    }
    for (const e of two) {
        memory.archive.push({ id: newId('a', memory.archive), from, to, ...e });
        summary.archive++;
    }
    for (const c of memory.clarifications) {
        if (one.used.includes(c.id)) {
            c.hits = (c.hits ?? 0) + 1;
            c.lastSeen = to;
        }
    }
    for (const c of [...memory.clarifications]) {
        if ((c.hits ?? 0) >= settings.promoteAfter) {
            memory.sections.facts = [memory.sections.facts, `- ${c.text}`].filter(Boolean).join('\n');
            memory.clarifications.splice(memory.clarifications.indexOf(c), 1);
            summary.promoted.push(c.text);
        } else if (to - (c.lastSeen ?? 0) > settings.forgetAfter) {
            memory.clarifications.splice(memory.clarifications.indexOf(c), 1);
            summary.forgotten.push(c.text);
        }
    }
    // Суть только главных героев и только один раз: готовую не перезаписывает.
    for (const [name, text] of Object.entries(one.essence ?? {})) {
        const hero = heroes.find((h) => sameName(h, name));
        if (!hero || memory.essence?.[hero]) continue;
        memory.essence = { ...memory.essence, [hero]: text };
        summary.essence.push(hero);
    }
    if (one.arc) {
        memory.arcName = one.arc.name || memory.arcName;
        memory.arcHint = one.arc.ended ? (one.arc.name || memory.arcName) : null;
        memory.arcEnd = one.arc.ended ? one.arc.lastMessage : null;
    }
    summary.changes = {
        sections: SECTIONS.filter(([k]) => (was.sections[k] ?? '') !== (memory.sections[k] ?? '')).map(([key, , label]) => ({ key, label, before: was.sections[key] ?? '', after: memory.sections[key] ?? '' })),
        cards: memory.cards.filter((c) => (c.text ?? '') !== was.cards.get(c.id)).map((c) => ({ id: c.id, name: c.name, before: was.cards.get(c.id) ?? '', after: c.text ?? '' })),
        archive: memory.archive.slice(was.archive).map((a) => ({ id: a.id, head: a.head, before: '', after: a.text ?? '' })),
    };
    return summary;
}

// Слова: что осталось, что добавилось, что убралось. Общее начало и конец не сравниваются, поэтому длинный текст с малой правкой считается быстро.
export function diffWords(before, after) {
    const a = String(before ?? '').split(/(\s+)/).filter(Boolean);
    const b = String(after ?? '').split(/(\s+)/).filter(Boolean);
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let endA = a.length;
    let endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
    const out = [];
    const push = (t, s) => { if (out.at(-1)?.t === t) out.at(-1).s += s; else if (s) out.push({ t, s }); };
    push('same', a.slice(0, start).join(''));
    const x = a.slice(start, endA);
    const y = b.slice(start, endB);
    if (x.length * y.length > 4000000) {
        push('del', x.join(''));
        push('add', y.join(''));
    } else {
        const w = y.length + 1;
        const lcs = new Uint32Array((x.length + 1) * w);
        for (let i = x.length - 1; i >= 0; i--) {
            for (let j = y.length - 1; j >= 0; j--) {
                lcs[i * w + j] = x[i] === y[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
            }
        }
        let i = 0;
        let j = 0;
        while (i < x.length || j < y.length) {
            if (i < x.length && j < y.length && x[i] === y[j]) { push('same', x[i]); i++; j++; }
            else if (j < y.length && (i === x.length || lcs[i * w + j + 1] >= lcs[(i + 1) * w + j])) push('add', y[j++]);
            else push('del', x[i++]);
        }
    }
    push('same', a.slice(endA).join(''));
    return out;
}

// Правки из окна проверки. Правится только то, что изменилось; вернёт, было ли что менять.
export function applyReview(memory, changes) {
    let changed = false;
    for (const x of changes.sections) {
        if (x.edited === undefined || x.edited === x.after) continue;
        memory.sections[x.key] = x.edited;
        changed = true;
    }
    for (const x of changes.cards) {
        const card = memory.cards.find((c) => c.id === x.id);
        if (!card || x.edited === undefined || x.edited === x.after) continue;
        card.text = x.edited;
        delete card.ru;
        changed = true;
    }
    for (const x of changes.archive) {
        const entry = memory.archive.find((a) => a.id === x.id);
        if (!entry || x.edited === undefined || x.edited === x.after) continue;
        entry.text = x.edited;
        changed = true;
    }
    return changed;
}

// Один вопрос другими словами: совпала почти вся короткая формулировка.
const questionWords = (text) => new Set((norm(text).match(/[а-яa-z0-9]{4,}/g) ?? []).map(stemOf));

export function sameQuestion(a, b) {
    const x = questionWords(a);
    const y = questionWords(b);
    if (!x.size || !y.size) return norm(a) === norm(b);
    const common = [...x].filter((w) => y.has(w)).length;
    return common / Math.min(x.size, y.size) > 0.75;
}

export function uniqueQuestions(list) {
    return list.filter((q, i) => !list.slice(0, i).some((x) => sameQuestion(x.text, q.text)));
}

// Ответ на вопрос: выбранный факт попадает в уточнения. «Неважно» (null) только убирает вопрос.
export function answerQuestion(memory, questionId, optionIndex, at) {
    const i = memory.questions.findIndex((q) => q.id === questionId);
    if (i < 0) return false;
    const [q] = memory.questions.splice(i, 1);
    if (optionIndex !== null && q.options[optionIndex]) {
        memory.clarifications.push({ id: newId('u', memory.clarifications), text: q.options[optionIndex].fact, hits: 0, lastSeen: at });
    }
    return true;
}

export function restoreCard(card) {
    const last = card.versions?.pop();
    if (last) card.text = last.text;
    return Boolean(last);
}

export function cosine(a, b) {
    if (!a || !b || a.length !== b.length) return 0;
    let dot = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
    return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

// Склонения: сравниваем по основе имени без окончания.
const stemOf = (word) => {
    const w = norm(word);
    if (w.length > 5) return w.slice(0, -2);
    return w.length >= 4 ? w.slice(0, -1) : w;
};

const NAME_NOISE = new Set(['дядя', 'дяди', 'тетя', 'тети', 'баба', 'бабушка', 'дед', 'дедушка', 'центральная', 'старый', 'старая', 'новый', 'новая', 'большой', 'большая', 'малый', 'малая', 'майор', 'капитан', 'лейтенант', 'полковник', 'сержант', 'доктор', 'врач', 'учитель', 'учительница', 'директор', 'друг', 'сосед', 'соседка', 'двор', 'дом', 'дома']);
// Слова, которые подходят кому угодно: ими можно вызвать карточку, но имя сильнее.
const GENERIC_KEYS = new Set(['мам', 'мама', 'папаша', 'бабка', 'баб', 'пап', 'мать', 'мамочка', 'мамка', 'папа', 'отец', 'папочка', 'батя', 'сын', 'сынок', 'дочь', 'дочка', 'брат', 'сестра', 'муж', 'жена', 'бабушка', 'баба', 'бабуля', 'дед', 'дедушка', 'дядя', 'тетя', 'друг', 'подруга', 'сосед', 'соседка', 'парень', 'девушка', 'мальчик', 'девочка', 'мужчина', 'женщина', 'врач', 'доктор', 'учитель', 'учительница', 'директор', 'майор', 'капитан', 'школа', 'дом', 'двор', 'квартира', 'комната', 'кухня']);

const hasStem = (word, hay) => new RegExp(`(^|[^а-яa-z])${stemOf(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[а-яa-z]*`).test(hay);

const hasPhrase = (key, hay) => new RegExp(`(^|[^а-яa-z])${key.split(/\s+/).map((w) => `${stemOf(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[а-яa-z]*`).join('\\s+')}`).test(hay);

// В скобках прозвище из одного слова считается именем, описание вроде «(друг соседа)» нет.
const nameWords = (name) => norm(name).replace(/\(([^)]*)\)/g, (_, x) => (/\s/.test(x.trim()) ? ' ' : ` ${x} `)).replace(/[«»"]/g, ' ').split(/\s+/).filter((w) => w.length >= 3 && !NAME_NOISE.has(w));

const isOwn = (word, own) => own.some((o) => stemOf(word).startsWith(o) || o.startsWith(stemOf(word)));
const ownStems = (heroes) => heroes.flatMap((h) => norm(h).split(/\s+/)).map(stemOf);
const quote = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Какое слово текста подошло. У общего слова окончание короткое, чтобы «мать» не находилась в «материале».
const wordIn = (key, hay, generic) => new RegExp(`(?:^|[^а-яa-z])(${quote(stemOf(key))}[а-яa-z]${generic ? '{0,3}' : '*'})(?:$|[^а-яa-z])`).exec(hay)?.[1];

// Все совпавшие имена и ключи карточки. Одно слово текста считается один раз, сколько бы ключей к нему ни подошло.
// Имя героя в чужой карточке не считается.
function keyHits(card, hay, heroes = []) {
    const own = ownStems(heroes);
    const hits = new Map();
    for (const w of nameWords(card.name)) {
        const found = isOwn(w, own) ? null : wordIn(w, hay);
        if (found) hits.set(found, { word: w, name: true });
    }
    for (const k of (card.keys ?? []).map(norm)) {
        if (/\s/.test(k)) {
            if (hasPhrase(k, hay)) hits.set(k.split(/\s+/).map(stemOf).join(' '), { word: k });
            continue;
        }
        if (k.length < 3 || isOwn(k, own)) continue;
        const generic = GENERIC_KEYS.has(k);
        const found = wordIn(k, hay, generic);
        if (found && !hits.has(found)) hits.set(found, { word: k, generic });
    }
    return hits;
}

// Прямое упоминание: имя или свой ключ. Общее слово само по себе не считается.
const mentionOf = (card, hay, heroes = []) => [...keyHits(card, hay, heroes).values()].find((h) => !h.generic)?.word;

// Ключ всегда одно или два слова, их может быть сколько угодно. Длинный ключ разбирается на слова.
export function cleanKeys(keys) {
    const seen = new Set();
    return (keys ?? []).flatMap((k) => {
        const text = String(k).replace(/[«»"]/g, ' ').trim();
        return text.split(/\s+/).length > 2 ? text.split(/\s+/) : [text];
    }).filter((k) => {
        const n = norm(k);
        if (n.length < 3 || seen.has(n)) return false;
        seen.add(n);
        return true;
    });
}

const LORE_GENERIC_KEYS = new Set(['мир', 'город', 'место', 'предмет', 'вещь', 'дверь', 'ключ', 'правило', 'закон', 'техника', 'способ', 'магия', 'сон', 'ритуал', 'world', 'city', 'place', 'item', 'thing', 'door', 'key', 'rule', 'law', 'technique', 'method', 'magic', 'dream', 'ritual']);
const LORE_CARD_MAX = 2;

export function cleanLoreKeys(keys) {
    const terms = (keys ?? []).map((key) => norm(key).replace(/[«»"“”]/g, '').replace(/\s+/g, ' ').trim());
    return [...new Set(terms)].filter((key) => {
        const words = key.split(' ');
        return key.length >= 3 && words.length <= 3 && (words.length > 1 || !(GENERIC_KEYS.has(key) || LORE_GENERIC_KEYS.has(key)));
    });
}

function hasLoreKey(key, hay) {
    const words = key.split(' ').map((word) => {
        const adjective = /^([а-я]{3,})(?:ый|ий|ая|яя|ое|ее|ые|ие)$/.exec(word);
        if (adjective) return `${quote(adjective[1])}(?:ый|ий|ая|яя|ое|ее|ые|ие|ого|его|ому|ему|ую|юю|ым|им|ой|ей|ом|ем|ых|их|ыми|ими)`;
        const noun = /^([а-я]{3,})[аяь]$/.exec(word);
        if (noun) return `${quote(noun[1])}(?:[аяуеыиюь]|ью|ой|ей|ам|ям|ах|ях|ами|ями)?`;
        const ending = /^[а-я]{4,}$/.test(word) ? '(?:[аяуеыию]|ом|ем|ов|ев|ам|ям|ах|ях|ами|ями)?' : '';
        return quote(word) + ending;
    }).join('\\s+');
    return new RegExp(`(?:^|[^а-яa-z0-9])${words}(?:$|[^а-яa-z0-9])`).test(hay);
}

function loreCue(card, hay, heroes = []) {
    const title = norm(card.name);
    const own = ownStems(heroes);
    const keys = cleanLoreKeys([title, ...(card.keys ?? [])]);
    return keys.filter((key) => (key.includes(' ') || !isOwn(key, own)) && hasLoreKey(key, hay))
        .sort((a, b) => b.length - a.length)[0];
}

// Старые длинные ключи чистятся один раз. Ключи лорбука и ручные правки после этого не трогаются.
export function cleanCardKeys(memory) {
    if (memory.keysClean === 2) return false;
    for (const c of memory.cards) if (!c.source?.world) c.keys = c.type === 'lore' ? cleanLoreKeys(c.keys) : cleanKeys(c.keys);
    memory.keysClean = 2;
    return true;
}

// ---------- Поиск по редким словам: без векторов и когда векторы недоступны ----------

const wordStems = (text) => new Set((norm(text).match(/[а-яa-z0-9]+/g) ?? []).filter((w) => w.length >= 4).map(stemOf));

// Ключевые слова считаются сами: слово тем важнее, чем в меньшем числе абзацев встречается.
export function keywordRank(pieces, query) {
    const asked = wordStems(query);
    const sets = pieces.map((p) => wordStems(`${p.head ?? ''} ${(p.keys ?? []).join(' ')} ${p.text}`));
    const df = new Map();
    for (const set of sets) for (const w of set) if (asked.has(w)) df.set(w, (df.get(w) ?? 0) + 1);
    const n = pieces.length;
    const need = Math.log(1 + n / 2);
    const rare = Math.max(2, n * 0.1);
    return pieces.map((p, i) => {
        let score = 0;
        for (const w of sets[i]) if (asked.has(w) && df.get(w) <= rare) score += Math.log(1 + n / df.get(w));
        return { p, score };
    }).filter((x) => x.score > 0 && x.score >= need).sort((a, b) => b.score - a.score);
}

// Ключ сцены проверяется отдельно в каждой реплике. Частоту считаем по записям, а не по их абзацам.
export function archiveCueMatches(pieces, messages, heroes = []) {
    const entries = new Map();
    for (const piece of pieces) {
        if (!piece.keys?.length) continue;
        if (!entries.has(piece.owner)) entries.set(piece.owner, []);
        entries.get(piece.owner).push(piece);
    }
    const own = ownStems(heroes);
    const byKey = new Map();
    for (const entry of [...entries.values()].reverse()) {
        for (const key of new Set(entry[0].keys.map(norm))) {
            if (key.length < 4 || GENERIC_KEYS.has(key) || (!key.includes(' ') && isOwn(key, own))) continue;
            if (!byKey.has(key)) byKey.set(key, []);
            byKey.get(key).push(entry);
        }
    }
    const common = Math.max(2, Math.floor(entries.size / 5));
    const cues = [];
    for (const [key, entries] of byKey) {
        if (entries.length > common) continue;
        const phrase = key.split(/\s+/).map((word) => {
            const ending = /^[а-я]{5,}$/.test(word) ? '(?:ами|ями|ов|ев|ей|ам|ям|ом|ем|ах|ях|[аяуеыию])?' : '';
            return quote(word) + ending;
        }).join('\\s+');
        const pattern = new RegExp(`(?:^|[^а-яa-z0-9])${phrase}(?:$|[^а-яa-z0-9])`);
        cues.push({ key, entries, pattern });
    }
    cues.sort((a, b) => a.entries.length - b.entries.length || b.key.length - a.key.length);
    const matches = new Set();
    const direct = [];
    const details = [];
    for (const message of messages) {
        const hay = norm(message);
        for (const cue of cues) {
            if (matches.has(cue.key) || !cue.pattern.test(hay)) continue;
            let hits = [];
            for (const entry of cue.entries) {
                hits = entry.filter((p) => cue.pattern.test(norm(p.text)));
                if (hits.length) break;
            }
            if (!hits.length) hits = cue.entries[0].slice(0, 1);
            if (direct.includes(hits[0])) continue;
            matches.add(cue.key);
            direct.push(hits[0]);
            if (hits.length > 1) details.push(hits.at(-1));
            break;
        }
    }
    return [...new Set([...direct, ...details])].slice(0, ARCHIVE_KEEP);
}

export function archiveSearchQuery(chat, fallback) {
    return chat.slice(-3).filter((message) => message.is_user && !authorCorrection(message))
        .map((message) => stripOoc(message.mes)).filter(Boolean).at(-1)?.slice(-3000) || fallback;
}

export function archiveContextMessages(chat) {
    const messages = [];
    for (let i = chat.length - 1; i >= 0 && messages.length < 4; i--) {
        const message = chat[i];
        if (message.is_system) continue;
        const text = authorCorrection(message) || stripOoc(message.mes);
        if (text) messages.push(text.slice(-750));
    }
    return messages.reverse();
}

export function recallArchive(pieces, { query, messages, archive, focused, heroes = [], limit }) {
    const current = archiveCueMatches(pieces, [query], heroes);
    const recent = archiveCueMatches(pieces, messages, heroes);
    const context = new Set(archive);
    const focus = new Set(focused);
    const shared = focused.slice(2).filter((piece) => context.has(piece)).slice(0, 2);
    const own = ownStems(heroes);
    const terms = [...wordStems(query)].filter((word) => word.length >= 3 && !own.some((name) => word === name));
    const matchesQuery = ({ p }) => {
        const words = wordStems(p.text);
        return terms.some((word) => words.has(word));
    };
    const match = new Set(keywordRank(pieces, query).filter(matchesQuery).map(({ p }) => p));
    const grounded = archive.filter((piece) => focus.has(piece) || match.has(piece));
    const momentPieces = pieces.filter((piece) => piece.owner?.startsWith('m-'));
    const moments = keywordRank(momentPieces, query).filter(matchesQuery).slice(0, 2).map(({ p }) => p);
    const primary = (focused.length ? focused : archive).slice(0, 2);
    // Остаток бюджета не заполняется совпадениями только из общего векторного поиска.
    return [...new Set([...current, ...primary.slice(0, 1), ...recent, ...primary, ...shared, ...moments, ...grounded])].slice(0, limit);
}

export function phraseByWords(text, phrases) {
    const stems = wordStems(text);
    let best = '';
    let top = 0;
    for (const p of phrases) {
        let score = 0;
        for (const w of wordStems(p)) if (stems.has(w)) score++;
        if (score >= top && score) { top = score; best = p; }
    }
    return best;
}

// Хэш для ST: в его хранилище векторов нужны числа.
export const numericHash = (h) => parseInt(h, 36);

// Старый индекс может вернуть один фрагмент несколько раз с разными UUID.
// Убираем повторы до лимита и сборки промпта, сохраняя порядок поиска.
export function uniqueVectorHits(hashes = [], known) {
    return [...new Set(hashes.map(Number))].map((h) => known.get(h)).filter(Boolean);
}

// Поле значка сбоку от него: справа, у края слева, а если сбоку тесно, под ним или над ним.
export function boxPlace(icon, view, height, wanted = 420, gap = 8, narrow = 220) {
    const right = view.w - icon.right - gap * 2;
    const left = icon.left - gap * 2;
    const clampTop = (y) => Math.max(gap, Math.min(y, view.h - height - gap));
    if (Math.max(right, left) >= narrow) {
        const onRight = right >= Math.min(wanted, left);
        const width = Math.min(wanted, onRight ? right : left);
        return { left: onRight ? icon.right + gap : icon.left - gap - width, top: clampTop(icon.top), width, maxHeight: view.h - gap * 2 };
    }
    const below = view.h - icon.bottom - gap * 2;
    const above = icon.top - gap * 2;
    const width = Math.min(wanted, view.w - gap * 2);
    const x = Math.max(gap, Math.min(icon.left, view.w - width - gap));
    if (below >= above) return { left: x, top: icon.bottom + gap, width, maxHeight: below };
    const maxHeight = above;
    return { left: x, top: Math.max(gap, icon.top - gap - Math.min(height, maxHeight)), width, maxHeight };
}

export function mentionedCards(cards, text) {
    const hay = norm(text);
    return cards.filter((c) => c.type === 'lore' ? loreCue(c, hay) : mentionOf(c, hay));
}

// Кто назван в тексте по имени: всё название целиком или слово из него, которого нет у других карточек.
export function namedCards(cards, text, heroes = []) {
    cards = cards.filter((card) => card.type !== 'lore');
    const hay = norm(text);
    const own = ownStems(heroes);
    const stems = cards.map((c) => nameWords(c.name).map(stemOf));
    const unique = (w) => stems.filter((x) => isOwn(w, x)).length === 1;
    return cards.filter((c) => {
        const whole = norm(c.name).replace(/\([^)]*\)/g, ' ').replace(/[«»"]/g, ' ').trim();
        if (whole && hasPhrase(whole, hay)) return true;
        return nameWords(c.name).some((w) => unique(w) && !isOwn(w, own) && wordIn(w, hay));
    });
}

export function pickCards(memory, options) {
    return [...explainCards(memory, options).keys()];
}

// Карточка и все причины, по которым она попала в запрос.
export function explainCards(memory, { query, loreQuery = query, ranked = [], extraIds = [], settings, scores = {}, heroes = [] }) {
    const chosen = new Map();
    const add = (c, why) => {
        if (!c) return;
        if (!chosen.has(c)) chosen.set(c, []);
        chosen.get(c).push(why);
    };
    const hay = norm(query);
    const regular = memory.cards.filter((c) => c.type !== 'lore');
    regular.filter((c) => c.always).forEach((c) => add(c, 'всегда'));
    const found = regular.map((c) => [c, keyHits(c, hay, heroes)]).filter(([, h]) => h.size);
    const holders = new Map();
    for (const [c, hits] of found) for (const id of hits.keys()) holders.set(id, [...(holders.get(id) ?? []), c]);
    // Редкий ключ весит больше: «мама» на троих даёт каждой треть, имя целиком своё.
    const score = new Map(found.map(([c, hits]) => [c, [...hits.keys()].reduce((sum, id) => sum + 1 / holders.get(id).length, 0)]));
    for (const [c, hits] of found) {
        const list = [...hits.entries()];
        const own = list.find(([id, h]) => h.name || (!h.generic && holders.get(id).length === 1));
        // Только общие слова: карточка приходит, если на эти слова нет претендента сильнее. Слово на четверых и больше только добавляет вес.
        const wins = own || list.some(([id]) => holders.get(id).length <= 3 && holders.get(id).every((x) => score.get(x) <= score.get(c)));
        if (!wins) continue;
        add(c, own ? `имя: ${own[1].word}` : `слово: ${list[0][1].word}`);
        chosen.get(c).score = score.get(c);
    }
    extraIds.forEach((id) => add(regular.find((c) => c.id === id), 'перегенерация'));
    ranked.filter((c) => c.type !== 'lore').slice(0, settings.cardsTop).forEach((c) => add(c, `смысл ${(scores[c.id] ?? 0).toFixed(2)}`));
    // Связи только от названных прямо: близкая по смыслу карточка не тянет за собой своих знакомых.
    for (const c of settings?.links === false ? [] : [...chosen.keys()]) {
        if (!chosen.get(c).some((w) => w.startsWith('имя') || w === 'всегда')) continue;
        for (const link of c.links ?? []) add(regular.find((x) => norm(x.name) === norm(link)), `связь: ${c.name}`);
    }
    const latest = norm(loreQuery);
    const lore = memory.cards.filter((c) => c.type === 'lore').map((card) => {
        const direct = loreCue(card, latest, heroes);
        return { card, direct, cue: direct ?? loreCue(card, hay, heroes) };
    }).filter((x) => x.cue)
        .sort((a, b) => Number(Boolean(b.direct)) - Number(Boolean(a.direct)) || b.cue.length - a.cue.length);
    for (const { card, cue } of lore.slice(0, LORE_CARD_MAX)) add(card, `слово: ${cue}`);
    return chosen;
}

// Какая фраза вызвала запись: сначала имя в тексте, иначе ближайшая по векторам.
export const phrasesOf = (text) => String(text).split(/(?<=[.!?…])\s+|\n+/).map((x) => x.trim()).filter((x) => x.length > 2).slice(-60);
export const phraseWithName = (card, phrases) => phrases.findLast((p) =>
    card.type === 'lore' ? loreCue(card, norm(p)) : keyHits(card, norm(p)).size) ?? '';

export function closestPhrase(vector, phrases, phraseVectors) {
    let best = '';
    let top = -Infinity;
    phrases.forEach((p, i) => {
        const score = cosine(vector, phraseVectors[i]);
        if (score > top) { top = score; best = p; }
    });
    return best;
}

export const entryTitle = (text) => {
    const first = String(text).split(/(?<=[.!?…])\s/)[0].trim();
    return first.length > 70 ? `${first.slice(0, 70).replace(/\s+\S*$/, '')}...` : first;
};

// Записи лорбука, которые отданы памяти: таверна их не вставляет, чтобы не было двойников.
export const loreKey = (world, uid) => `${world}:${uid}`;
export const handedLore = (memory) => new Set((memory?.cards ?? []).filter((c) => c.source?.world).map((c) => loreKey(c.source.world, c.source.uid)));

export function dropHanded(lists, handed) {
    for (const list of lists) {
        for (let i = list.length - 1; i >= 0; i--) {
            if (handed.has(loreKey(list[i].world, list[i].uid))) list.splice(i, 1);
        }
    }
}

// Карточки из лорбука, текст которых память успела изменить.
export const loreChanges = (memory) => (memory?.cards ?? []).filter((c) => c.source?.world && c.lore !== undefined && c.text !== c.lore);

// Год сюжета берётся из раздела «Сейчас», возраст считается сам и не устаревает.
export function storyYear(memory) {
    const found = String(memory.sections.now ?? '').match(/\b(1[0-9]{3}|2[0-9]{3})\b/);
    return found ? Number(found[1]) : null;
}

function ageNote(card, year) {
    if (!card.born || !year || year < card.born) return '';
    return ` ${year - card.born} лет (в ${year}, год рождения ${card.born}).`;
}

export const PROMPT_RULE = 'Прошлое бери из сыгранных сцен и памяти. Если чат, архив, карточка или незакрытая нить противоречат «Постоянному» или уточнениям, опирайся на «Постоянное» и уточнения. При расхождении авторских поправок действует более поздняя. Устаревший статус и прежнее место считай частью прошлого, если канон их изменил. Если канон снимает только часть вопроса, оставшуюся часть считай открытой. Помни порядок связанных событий и все открытые условия сделок. Не придумывай встреч и общих воспоминаний. Карточки содержат сведения о персонажах, местах и правилах мира. Любые примеры речи и цитаты в карточках пропускай при написании ответа. Архив описывает уже сыгранные сцены. Учитывай их последствия и не разыгрывай их заново. Возвращайся к прежним репликам, присказкам и шуткам только когда текущий разговор прямо к ним отсылает. Если собеседник возвращается к уже обсуждавшемуся, продолжай с того места, на котором они остановились. Не задавай заново вопрос, на который персонаж уже получил ответ. Если подробность неизвестна, пиши без конкретики. Персонаж не может знать или намекать на то, чего не знает по разделу «секреты», даже если факт встречается в других разделах памяти. Для текущей сцены учитывай подтверждённые изменения из разделов «факты_персоны» и «факты_бота», если описание героя относится к другому периоду сюжета.';

export const SCENE_RULE = '<ведение_сцены>\nУже сыгранное считай известным. Опирайся на память в новых действиях, решениях и реакциях персонажей. После обязательного оформления переходи сразу к тому, что герой делает, говорит или замечает в этой сцене. Знакомую технику примени, с известным героем обращайся с учётом их отношений. Удали из ответа фразы и абзацы, которые только объясняют знакомый приём или перечисляют прошлые события, даже если они поданы как мысли героя. Напомни одну нужную деталь по прямой просьбе или если без неё непонятен новый поворот. Герой может кратко объяснить нужное тому, кто этого ещё не знает.\n</ведение_сцены>';

export function buildPrompt(memory, cards, archive) {
    const body = formatMemory(memory, { forGame: true });
    const regular = cards.filter((c) => c.type !== 'lore');
    const lore = cards.filter((c) => c.type === 'lore');
    const shown = new Set(cards.map((c) => c.id));
    const index = memory.cards.filter((c) => c.type !== 'lore' && !shown.has(c.id)).map((c) => `- ${c.name}: ${cardFacts(c.line)}`).join('\n');
    if (!body && !index && !cards.length && !archive.length) return '';
    const parts = [`<память>\n${body}\n</память>`];
    if (index) parts.push(`<список_карточек>\n${index}\n</список_карточек>`);
    const year = storyYear(memory);
    if (regular.length) parts.push(`<персонажи_и_места>\n${regular.map((c) => `${c.name}.${ageNote(c, year)} ${cardFacts(c.text)}`).join('\n\n')}\n</персонажи_и_места>`);
    if (lore.length) parts.push(`<лор>\n${lore.map((c) => `${c.name}. ${cardFacts(c.text)}`).join('\n\n')}\n</лор>`);
    if (archive.length) parts.push(`<подробности_из_прошлого>\n${mergePieces(archive).join('\n\n')}\n</подробности_из_прошлого>`);
    parts.push(`<правило>${PROMPT_RULE}</правило>`);
    return parts.join('\n');
}

export const tokensOf = (text) => Math.ceil(String(text).length / 3);

// Важность карточки: 0 всегда, 1 названа в тексте, 2 по смыслу, 3 только по связи. Чем позже названа, тем важнее.
export function cardRanks(why, query) {
    const hay = norm(query);
    const ranks = new Map();
    for (const [card, reasons] of why) {
        const word = reasons.find((w) => w.startsWith('имя'))?.slice(5);
        const tier = reasons.includes('всегда') ? 0 : word ? 1 : reasons.some((w) => w.startsWith('смысл') || w.startsWith('слово') || w === 'перегенерация') ? 2 : 3;
        ranks.set(card, { tier, score: reasons.score ?? 0, pos: word ? hay.lastIndexOf(stemOf(word)) : -1 });
    }
    return ranks;
}

export const ARCHIVE_KEEP = 4;

// Вставка не больше лимита. Сначала уходят карточки по связи, потом по очереди дальний абзац архива и наименее
// важная карточка, пока от архива не останется ARCHIVE_KEEP. Отброшенное остаётся в памяти.
export function fitMemory(memory, cards, archive, limit, ranks = new Map()) {
    const c = [...cards];
    const a = [...archive];
    const tierOf = (x) => ranks.get(x)?.tier ?? (x.always ? 0 : 2);
    const weakest = () => {
        let worst = -1;
        c.forEach((x, i) => {
            if (tierOf(x) === 0) return;
            const [a, b] = [ranks.get(x), ranks.get(c[worst])];
            const weaker = () => ((a?.score ?? 0) !== (b?.score ?? 0) ? (a?.score ?? 0) < (b?.score ?? 0) : (a?.pos ?? -1) <= (b?.pos ?? -1));
            if (worst < 0 || tierOf(x) > tierOf(c[worst]) || (tierOf(x) === tierOf(c[worst]) && weaker())) worst = i;
        });
        return worst;
    };
    let archiveTurn = true;
    while (tokensOf(buildPrompt(memory, c, a)) > limit) {
        const w = weakest();
        if (w >= 0 && tierOf(c[w]) === 3) c.splice(w, 1);
        // Три последних названных уходят только после архива: это те, кто сейчас в сцене.
        else if (a.length > ARCHIVE_KEEP && (archiveTurn || w < 0 || (tierOf(c[w]) === 1 && c.filter((x) => tierOf(x) === 1).length <= 3))) { a.pop(); archiveTurn = false; }
        else if (w >= 0 && (tierOf(c[w]) > 0)) { c.splice(w, 1); archiveTurn = true; }
        else if (a.length) a.pop();
        else break;
    }
    return { cards: c, archive: a };
}


// Арка сжимает растущие разделы, а не только события. Убранное остаётся в поиске.
// Нити, секреты и факты о героях меняются при обычной обработке чата.
export const ARC_SECTIONS = ['events', 'moments', 'met', 'relations', 'items'];
export const ARC_EVENTS_LIMIT = 800;

export function arcPrompt(memory, { arcEnd = null } = {}) {
    const cut = arcEnd
        ? `Арка закончилась на сообщении #${arcEnd}. Сжимай только то, что было до конца этого сообщения. Всё, что случилось позже, оставь подробно, по дням: это начало новой арки.`
        : 'Сжимай текущую арку целиком.';
    const tags = ARC_SECTIONS.map((k) => SECTIONS.find(([x]) => x === k)[1]);
    const memoryText = SECTIONS.filter(([k]) => ARC_SECTIONS.includes(k) || ['now', 'threads', 'secrets'].includes(k)).map(([k, tag]) => memory.sections[k] ? `<${tag}>\n${memory.sections[k]}\n</${tag}>` : '').filter(Boolean).join('\n');
    return {
        system: `Закрывается арка длинной ролевой игры. Сожми память: закрытая арка должна занимать мало места. Подробности остаются в архиве, убранное из разделов тоже остаётся в поиске, поэтому сжимать можно смело.\n\n${RULES}\n\n${cut}\n\nЧто сделать с закрытой аркой:\n- события: один связный абзац, не больше ${ARC_EVENTS_LIMIT} символов: что случилось и почему это важно. Уже закрытые арки (с пометкой arc closed) не удлинять, можно сжать ещё. В начале абзаца даты арки и пометка arc closed.\n- памятные_моменты: от закрытой арки 3-5 самых важных моментов, каждый одним предложением с датой, время без минут.\n- кто_с_кем_встречался: от закрытой арки одна строка на пару: когда впервые встретились и чем это кончилось. Повторные встречи не перечислять.\n- отношения: только как сейчас, одна-две строки на пару. История отношений уже в событиях.\n- вещи: убрать то, что больше не всплывёт.\n\nНичего нового не добавлять: только сжимать, убирать и переводить на английский. Каждый раздел, который поменялся, верни целиком. Раздел без изменений не возвращай. Разделы «сейчас», «незакрытые_нити» и «секреты» только для контекста, их не возвращать.`,
        user: `${authorFacts(memory)}<память>\n${memoryText}\n</память>\n\nВерни строго в этом виде, по одному блоку на раздел (${tags.join(', ')}):\n<раздел имя="события">полный новый текст раздела</раздел>\n<конец/>\n\nЯзык: английский, имена кириллицей.\nОтвет обязан заканчиваться строкой <конец/>.`,
    };
}

// Раздел, который после сжатия стал длиннее, не меняется: значит, модель не сжала, а переписала.
export function applyArc(memory, parsed, { to = 0 } = {}) {
    const summary = { sections: [], cardsNew: [], cardsUpdated: [], proposed: [], archive: 0, questions: 0, promoted: [], forgotten: [], notApplied: [], longer: [] };
    const was = { ...memory.sections };
    for (const key of ARC_SECTIONS) {
        const text = parsed.sections?.[key];
        if (text === undefined || text === (was[key] ?? '')) continue;
        if (text.length > (was[key] ?? '').length) {
            summary.longer.push(key);
            continue;
        }
        keepDropped(memory, key, text, to, true);
        memory.sections[key] = text;
        summary.sections.push(key);
    }
    summary.changes = {
        sections: SECTIONS.filter(([k]) => (was[k] ?? '') !== (memory.sections[k] ?? '')).map(([key, , label]) => ({ key, label, before: was[key] ?? '', after: memory.sections[key] ?? '' })),
        cards: [],
        archive: [],
    };
    return summary;
}

// Куда ставить память: свой макрос, готовое место для саммари или конец Main. Пресет не меняется.
export function chooseSlot(enabledContents) {
    const text = enabledContents.join('\n');
    if (text.includes('{{pamyat}}')) return 'pamyat';
    if (text.includes('{{summary}}')) return 'summary';
    return 'main';
}

// Суть персонажа: по одному предложению сразу после чата, чтобы модель не забывала, как они говорят.
export function parseEssence(text) {
    return Object.fromEntries(matchAll(text, /<суть\s+([^>]*)>([\s\S]*?)<\/суть>/g).map((m) => [attr(m[1], 'имя'), cleanDash(m[2])]).filter(([name, value]) => name && value));
}

export function essenceBlock(memory, names) {
    const lines = names.map((n) => [n, memory?.essence?.[n]]).filter(([, value]) => value).map(([n, value]) => `${n}: ${value}`);
    return lines.length ? `<суть_персонажа>\n${lines.join('\n')}\n</суть_персонажа>` : '';
}

// Список моделей в любом виде: массив, вложенный data или объект с именами в ключах.
export function modelIds(data, depth = 0) {
    if (data === null || data === undefined || depth > 4) return [];
    if (typeof data === 'string') return [data];
    if (Array.isArray(data)) return data.flatMap((m) => (typeof m === 'string' ? [m] : (typeof (m?.id ?? m?.name ?? m?.model) === 'string' ? [m.id ?? m.name ?? m.model] : []))).map((m) => m.replace(/^models\//, ''));
    if (typeof data !== 'object') return [];
    for (const key of ['data', 'models', 'result', 'list', 'items']) {
        const found = modelIds(typeof data[key] === 'string' ? null : data[key], depth + 1);
        if (found.length) return found;
    }
    const values = Object.values(data);
    const isMap = depth > 0 && values.length && values.every((v) => v && typeof v === 'object' && !Array.isArray(v));
    return isMap ? Object.keys(data) : [];
}

const isLocalUrl = (url) => {
    try {
        return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
    } catch {
        return false;
    }
};

// Какие ключи таверны пробовать для профиля. На чужой адрес не отправляем лишних ключей:
// только ключ профиля, а если его больше нет, активный. Остальные только на свой компьютер.
export function secretCandidates(profile, secrets, url) {
    const list = Array.isArray(secrets) ? secrets : [];
    const own = list.find((k) => k.id === profile['secret-id']);
    if (own) return [own, ...(isLocalUrl(url) ? list.filter((k) => k !== own) : [])];
    const active = list.filter((k) => k.active);
    return isLocalUrl(url) ? [...active, ...list.filter((k) => !k.active)] : active;
}
