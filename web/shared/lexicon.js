// Pyre lexicon — low-effort reply vocabulary (multilingual, crypto-native).
// Shared by the Node analyzer and the browser (Coach). Pure data + tiny helpers.

export const CATS = [
  { key: 'gm',        label: 'GM / greetings',      short: 'GM',        base: 50, tone: 'burn' },
  { key: 'gn',        label: 'GN / goodbyes',       short: 'GN',        base: 50, tone: 'burn' },
  { key: 'smalltalk', label: 'Small talk',          short: 'Small talk',base: 45, tone: 'burn' },
  { key: 'hype',      label: 'Empty hype',          short: 'Hype',      base: 42, tone: 'burn' },
  { key: 'ack',       label: 'Acknowledgement',     short: 'Ack',       base: 35, tone: 'burn' },
  { key: 'emoji',     label: 'Emoji / empty',       short: 'Emoji',     base: 45, tone: 'burn' },
  { key: 'shill',     label: 'Shill / link / CA',   short: 'Shill',     base: 40, tone: 'burn' },
  { key: 'micro',     label: 'Micro (1–3 words)',   short: 'Micro',     base: 28, tone: 'review' },
  { key: 'media',     label: 'Media only',          short: 'Media',     base: 18, tone: 'review' },
  { key: 'short',     label: 'Short (4–6 words)',   short: 'Short',     base: 12, tone: 'keep' },
  { key: 'context',   label: 'Contextual (7+ words / question)', short: 'Contextual', base: 0, tone: 'keep' },
  { key: 'thread',    label: 'Own thread',          short: 'Thread',    base: 0, tone: 'keep' },
];
export const CAT_INDEX = Object.fromEntries(CATS.map((c, i) => [c.key, i]));

export const TARGETS = [
  { key: 'oon',       label: 'Out of network' },
  { key: 'follower',  label: 'Follower only' },
  { key: 'following', label: 'Following only' },
  { key: 'mutual',    label: 'Mutual' },
  { key: 'self',      label: 'Yourself (thread)' },
];

const P = (cls, list) => list.map(p => [p, cls]);

// Phrases are written already normalized (lowercase, no accents, no apostrophes).
const PHRASES = [
  ...P('gm', [
    'gm', 'gmgm', 'gmgmgm', 'gms', 'gmski', 'gmzer', 'gmorning', 'gmornin', 'gmorn', 'gmgmski',
    'good morning', 'good mornin', 'good morn', 'goodmorning', 'morning', 'mornin', 'morn',
    'top of the morning', 'top o the morning', 'top of the mornin', 'grand rising', 'rise and shine',
    'gee em', 'jee em', 'g to the m', 'gee emm',
    'bonjour', 'bjr', 'buenos dias', 'buen dia', 'buongiorno', 'bongiorno', 'buon giorno', 'bom dia',
    'guten morgen', 'ohayo', 'hola', 'holazer', 'ola', 'salam', 'salaam', 'slm', 'salam alaykum',
    'salam aleykum', 'salam alaikum', 'assalamualaikum', 'assalamu alaikum', 'salamalaykum',
    'shalom', 'shalomaleykum', 'shalomalekoum', 'shalomalaykum', 'shalom aleykum', 'shalom alekoum',
    'shalom alaykum', 'salut', 'coucou', 'namaste', 'eeskeetit', 'eskeetit', 'esskeetit', 'eeskeetitzer',
    'hello', 'helo', 'hellooo', 'hi', 'hii', 'hey', 'heyy', 'heyyy', 'hiya', 'howdy', 'greetings', 'aloha',
    'happy monday', 'happy tuesday', 'happy wednesday', 'happy thursday', 'happy friday',
    'happy saturday', 'happy sunday', 'happy weekend', 'happy friyay', 'happy new week', 'happy day',
    'have a nice day', 'have a great day', 'have a good day', 'have a blessed day', 'have a nice one',
    'enjoy your day', 'enjoy the day', 'enjoy your weekend', 'enjoy', 'grant day', 'great day', 'nice day',
    'good day', 'blessed day', 'time to shine', 'new day', 'new week', 'another day', 'rise',
  ]),
  ...P('gn', [
    'gn', 'gngn', 'gnn', 'gnski', 'gnzer', 'good night', 'goodnight', 'good nite', 'gnight', 'nite', 'night',
    'nighty', 'nighty night', 'sleep well', 'sleep tight', 'sleep easy', 'sweet dreams', 'sweet dream',
    'sweat dream', 'sweat dreams', 'bonne nuit', 'bonsoir', 'buenas noches', 'buona notte', 'buonanotte',
    'bye', 'bye bye', 'byebye', 'byeee', 'bb', 'see you', 'see ya', 'see u', 'cya', 'ciao', 'ttyl',
    'later', 'laters', 'take care', 'catch you later', 'catch you on the flip', 'good evening', 'evening',
    'rest well', 'rest up',
  ]),
  ...P('smalltalk', [
    'wesh', 'wsh', 'yo', 'yoo', 'yooo', 'sup', 'wassup', 'whatsup', 'whats up', 'what up', 'wsg', 'wagwan',
    'how are you', 'how r u', 'how are u', 'how you doing', 'how u doing', 'hows it going', 'how is it going',
    'how did you feel', 'how do you feel', 'hows your day', 'how was your day', 'how are things', 'wyd',
    'what are you doing', 'hru', 'hbu', 'and you', 'u good', 'you good', 'all good',
  ]),
  ...P('hype', [
    'lfg', 'lfgg', 'lfggg', 'lets go', 'letsgo', 'lesgo', 'lessgo', 'lesss go', 'lets goo', 'lets gooo',
    'wagmi', 'gmi', 'ngmi', 'based', 'bullish', 'bullish af', 'super bullish', 'up only', 'probably nothing',
    'get money', 'lets get this bread', 'get this bread', 'send it', 'moon', 'to the moon', 'mooning',
    'pump it', 'huge', 'massive', 'insane', 'fire', 'lit', 'sheesh', 'w', 'big w', 'dub', 'gg', 'gl',
    'glhf', 'good luck', 'alpha', 'bullrun', 'bull run', 'hodl', 'wen', 'wen moon', 'soon', 'ser', 'lfw',
    'bags packed', 'aping', 'aped', 'ape in', 'lets ride', 'locked in', 'locked', 'lock in', 'cooking',
    'we cooking', 'its happening', 'here we go', 'bullposting', 'send',
  ]),
  ...P('ack', [
    'yes', 'yess', 'yesss', 'yep', 'yup', 'yeah', 'ya', 'true', 'so true', 'facts', 'fax', 'real', 'so real',
    'this', 'same', 'same here', 'agreed', 'agree', 'exactly', 'indeed', 'ty', 'thanks', 'thank you', 'thx',
    'tysm', 'ty fam', 'congrats', 'congratulations', 'nice', 'cool', 'great', 'perfect', 'awesome', 'amazing',
    'love this', 'love it', 'love', 'lol', 'lmao', 'haha', 'hahaha', 'ok', 'okay', 'k', 'sure', 'always',
    'you too', 'u too', 'same to you', 'cheers', 'respect', 'noted', 'wow', 'damn', 'nah', 'no', 'fr',
    'frfr', 'ikr', 'bet', 'word', 'goat', 'beautiful', 'well said', 'well done', 'good one', 'big', 'wild',
  ]),
];

// Words that carry no information on their own (terms of address, connectors).
export const FILLER = new Set([
  'fam', 'familia', 'family', 'fren', 'frens', 'friend', 'friends', 'my', 'guy', 'guys', 'legend', 'legends',
  'boss', 'bosses', 'homie', 'homies', 'degen', 'degens', 'og', 'ogs', 'buddy', 'bud', 'bro', 'bruh', 'brother',
  'bruv', 'sis', 'sister', 'king', 'queen', 'sir', 'man', 'dude', 'mate', 'gang', 'team', 'chief', 'champ',
  'all', 'everyone', 'everybody', 'yall', 'you', 'u', 'to', 'and', 'too', 'again', 'dear', 'ski', 'zer',
  'mr', 'mrs', 'ms', 'boo', 'babe', 'sweetie', 'love', 'darling', 'people', 'world', 'ct', 'xfam', 'famski',
  'sirski', 'broski', 'a', 'the', 'very', 'so', 'much', 'super', 'really', 'great', 'nice', 'good', 'happy',
]);

const PHRASE_MAP = new Map(PHRASES);
const MAX_PHRASE = Math.max(...PHRASES.map(([p]) => p.split(' ').length));

const CLASS_PRIORITY = ['gm', 'gn', 'smalltalk', 'hype', 'ack'];

/** Body of a reply: drop leading @mentions and t.co links. */
export function replyBody(fullText) {
  return String(fullText || '')
    .replace(/^(?:\s*@\w+)+\s*/, '')
    .replace(/https?:\/\/t\.co\/\w+/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .trim();
}

/** Lowercase, accent-free, emoji/punct-free word tokens. `$` kept for cashtags. */
export function tokenize(body) {
  return String(body || '').toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[’'`´]/g, '')
    .replace(/[^\p{L}\p{N}$\s]/gu, ' ')
    .split(/\s+/).filter(Boolean);
}

const RE_CA = /\b(?:0x[a-fA-F0-9]{40}|[1-9A-HJ-NP-Za-km-z]{32,48}(?:pump)?)\b/;
const RE_SHILL_WORDS = /\b(?:pump\.fun|dexscreener|birdeye|t\.me\/|discord\.gg|join my|check my (?:bio|pin)|dm me|follow back|f4f|follow me)\b/i;

/**
 * Lexical analysis of a reply body.
 * Returns { cls: 'gm'|'gn'|...|null, matched, unknown, wc, skeleton, question, cashtags, ca }
 */
export function lex(body) {
  const toks = tokenize(body);
  const classes = new Set();
  const skel = [];
  let matched = 0, unknown = 0, i = 0, cashtags = 0;
  while (i < toks.length) {
    let hit = null, len = 0;
    for (let n = Math.min(MAX_PHRASE, toks.length - i); n >= 1; n--) {
      const key = toks.slice(i, i + n).join(' ');
      const c = PHRASE_MAP.get(key);
      if (c) { hit = c; len = n; break; }
    }
    if (hit) {
      classes.add(hit); matched += len;
      const key = toks.slice(i, i + len).join(' ');
      if (skel[skel.length - 1] !== key) skel.push(key);
      i += len; continue;
    }
    const t = toks[i];
    if (t.startsWith('$') && t.length > 1) { cashtags++; skel.push('$'); }
    else if (FILLER.has(t)) { matched++; if (skel[skel.length - 1] !== '~') skel.push('~'); }
    else { unknown++; if (skel[skel.length - 1] !== '*') skel.push('*'); }
    i++;
  }
  let cls = null;
  for (const c of CLASS_PRIORITY) if (classes.has(c)) { cls = c; break; }
  return {
    cls, classes: [...classes], matched, unknown, wc: toks.length, toks,
    skeleton: skel.join(' '),
    question: /\?/.test(body) && toks.length >= 3,
    cashtags,
    ca: RE_CA.test(body),
    shillWords: RE_SHILL_WORDS.test(body),
  };
}

/**
 * Category for a reply.
 * @param {string} body        reply body (no leading mentions)
 * @param {object} o           { self, media, extUrls, hashtags }
 */
export function categorize(body, o = {}) {
  const L = lex(body);
  let cat;
  if (o.self) cat = 'thread';
  else if (L.wc === 0) cat = o.media ? 'media' : 'emoji';
  else if (L.ca || L.shillWords || o.extUrls > 0 || (L.cashtags > 0 && L.unknown <= 1 && L.wc <= 3)) cat = 'shill';
  else if (L.cls && (L.unknown <= 1 || (L.unknown <= 2 && L.matched >= 2 && !L.question))) cat = L.cls;
  else if (L.question && L.wc >= 4) cat = 'context';
  else if (L.wc <= 3) cat = 'micro';
  else if (L.wc <= 6) cat = 'short';
  else cat = 'context';
  return { cat, lex: L };
}
