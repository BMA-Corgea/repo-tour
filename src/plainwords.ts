/**
 * T-115: the everyday words a model's sentence about a call may use without the stop showing them.
 *
 * The check in `runask.ts` works from a closed list: a word that is neither here nor in the stop may be the name of
 * something (`redis`, `alice`, `refund`), so the sentence is refused and the recorded words take its place. Words are
 * in their base form; `isPlain` also takes the usual endings.
 */
const BASE = `
able about above absent abstract accept access according account act action active actual actually add addition additional address adjust after again against
agree ahead alike allow alone along already also alter alternative although always among amount analyse analyze another answer any anything apart appear append applied apply
appropriate argument arrange array arrive ask assemble assign associate assume attach attempt attribute automatic automatically available avoid aware away
back background bare base basic batch become been before begin behave behavior behaviour behind below beside best better between beyond bind binary bit blank block body bool boolean
both bottom bound boundary box branch bracket break bridge brief bring broken browser buffer build built bundle by byte
cache calculate call caller can cancel candidate capture care carry case cast catch cause certain chain chance change channel character check child children choice choose chosen chunk clean
cleanup clear client close code collect collection colon color colour column combine come comma command comment common communicate compare compatible compile complete completed complex component compose compute
concrete condition configuration configure confirm connect connection consider consist constant construct consume contain container content context continue control conversion convert copy core correct
correspond correspondingly cost could count counter cover create creation criteria current currently custom cut cycle
data database date day deal decide decimal decision declare decode decorate decorator deep default defer define definition delay delegate delete deliver delimiter depend depth derive describe description
descriptor design desired destination detail detect determine develop device dictionary different difference digit direct direction directly directory discard discover display distinct divide document done double down
draw drive driver drop due duplicate duration during dynamic
each earlier early easy edge effect effective either element else empty enable enclose encode encounter end endpoint enforce engine enough ensure enter entire entirely entry environment equal equivalent error escape
especially establish evaluate even event eventual eventually ever every everything exact exactly examine example except exception exchange exclude execute execution exist existing exit expand expect expensive explicit
explicitly expose express expression extend extension external extra extract
fact factor factory fail failure fall fallback false far fast feature feed fetch few field figure file fill filter final finally find fine finish first fit fix fixed flag flat float flow flush fold folder follow following
for force foreign fork form formal format formatted former forward found frame framework free fresh from front full fully function further future
gather general generate generator generic get give given global go going gone good grammar graph greater group grow guard guess
half hand handle handler handoff handshake happen hard hash have head header heading hear heavy height held help helper hence here hidden hide hierarchy high higher highlight hold holder hook host how however human
idea identical identify identifier identity if ignore immediate immediately implement implementation implicit import important in inbound include incoming incomplete indent indentation independent index indicate
individual infer info inform information inherit initial initialise initialize initially inject inline inner input insert inside inspect install instance instantiate instead instruct instruction integer intend interact
interface intermediate internal internally interpret interval into introduce invalid invoke involve issue item iterate iteration iterator itself
join judge jump just
keep key keyword kind know known
label lack language large largest last late later latest latter layer layout lead leading leaf least leave leaving left length less let letter level library life light like likely limit line link list listen literal little live
load local locate location lock log logic logical long longer look lookup loop lose lost low lower lowercase
machine made main maintain major make manage manager manner manual many map mapping mark marker markup match matter maximum may mean meaning means measure meet member memory mention merge message meta metadata method middle might
minimal minimum minor minus miss missing mode model modify module moment more most mostly move much multiple must mutable
name namely narrow native natural near nearby necessary need negative neither nest network never new newline newly next no node none nor normal normalise normalize normally not note nothing notice now null number numeric
object obtain occur of off offer offset often old omit on once one ongoing only onto open operate operation operator opportunity opposite option optional or order ordered ordinary origin original other otherwise ought out outbound outer
outcome outgoing output outside over overall overlap override own owner
pack package packet pad padding page pair parameter parent parse parser part partial particular party pass password past path pattern pause peer pending people per perform perhaps permission permit persist phase pick piece place
placeholder plain plan platform play plug plus point policy pool popular populate port portion position positive possible possibly post potential prefer prefix prepare preparation present preserve press prevent previous
previously primary primitive print prior priority private probably problem procedure proceed process produce product program progress project promise proper properly property proposal protect protocol prove provide proxy public pull punctuation
pure purpose push put
qualify quality query question queue quick quickly quit quote
raise random range rather raw reach read reader ready real reason rebuild receive recent recognise recognize record recursion recursive recursively redirect reduce refer reference refuse regard register regular reject relate relation relative release
relevant rely remain remainder remaining remember remote remove rename render repeat repeated repeatedly replace reply report represent representation request require requirement reset resolve resource respect respective respectively respond
response rest restore restrict result resume retain retrieve retry return reusable reuse reverse rewrite right role root rough round route row rule run runtime
safe safely same sample satisfy save say scan schedule scheme scope screen script search second section secure see seek seem segment select selection self semantic send sense separate separately separator sequence serialise serialize series serve server
service session set setting settle setup several shape share short should show shown side sign signal signature significant similar simple simply since single size skip slash slice slight slot slow small so socket some something sometimes
somewhere soon sort source space spacing special specific specifically specify split square stack stage stand standard start state statement static status stay step still stop storage store straight stream strict string strip strong structure
style sub subclass subject submit subsequent substitute succeed success successful successfully such suffix suggest suit suitable sum supply support suppose sure switch symbol syntax synchronous system
table tag take target task tell template temporary term terminal test text than that the their them then there therefore these they thing think this those though through throughout thus tie tight time timeout timestamp title to today
together toggle token too tool top total touch toward towards trace track traffic trail trailing transfer transform translate transmission transmit transport traverse treat tree trigger trim true truncate try tuple turn type typical
unchanged under underlying understand unexpected unicode uniform unique unit unknown unless unpack unset until unused up update upload upon upper uppercase usage use useful user usual usually utility
valid validate validation value variable variant various verification verify version very via view visible visit
cannot wait walk want warn warning was watch way we web weight well were what whatever when whenever where whereas whether which whichever while white whitespace who whole whose why wide width will window wire wish with within without wo word work
worker world would wrap wrapper write writer written wrong
adapter application apply attach callable lay leftover blueprint border bracket broad cell clamp comparison compress concat concatenate cookie corner counterpart decompress derive edge emit environ expire footer gather hold horizontal identifier
info iterable join lookup merge nest newline outer paragraph parenthesis parentheses password postprocess preprocess produce quote regex rejoin reindent retry rounded semicolon skip socket span statement status stop subcommand
step stylesheet suffix swap tokenize trim underlying unquoted username vertical whichever callback certificate cookie credential proxy scheme host port tls hostname redirect hop pool verb usage wire
yes yet yield you your zero ca
accumulate acquire align ancestor approximate archive average await backoff ban banner because bold bought buffered busy button buy center centre cents chapter checksum
chunked city click collapse colourful concurrent country customer deadline decrypt delivery deny descendant deserialise deserialize digest download drag eager eagerly
encrypt estimate expiry exponential fancy fingerprint flatten focus forbid friend goes goodbye grace grant greet greeting grid guest hello hover instant invoice jitter
lazily lazy locale margin median menu multiply neighbor neighbour nested nesting paid palette panel parallel patient percent pipe pixel plural polite pretty pricing
quarter quota race rapid ratio receipt recover recovery refresh renew revoke roll sales salt scheduled scroll sell sentence shade shop shuffle sibling signed simultaneous
simultaneously singular slowly sold splice squash stable stale styled subtotal subtract superclass survive tally tap theme thread threshold throttle tidy tolerance
transaction translation triple unfold unlock unpaid unwrap unzip visitor vowel weigh welcome zip price
`;
const WORDS = new Set(BASE.split(/\s+/).filter(Boolean));

/** A word and what it may be once a usual ending is taken off. */
export function stemsOf(word: string): string[] {
  const w = word.toLowerCase();
  const out = [w];
  const add = (s: string): void => { if (s.length > 2) out.push(s); };
  for (const end of ['s', 'es', 'd', 'ed', 'ing', 'r', 'er', 'ers', 'rs', 'ly', 'al']) {
    if (!w.endsWith(end)) continue;
    const s = w.slice(0, -end.length);
    add(s);
    if (end === 'ing') add(`${s}e`);
    if (/([bdglmnprt])\1$/.test(s)) add(s.slice(0, -1));
    if (/^(?:es|ed)$/.test(end) && s.endsWith('i')) add(`${s.slice(0, -1)}y`);
  }
  return out;
}

export function isPlain(word: string): boolean { return stemsOf(word).some((s) => WORDS.has(s)); }

/** Numbers in words, which a sentence may state only when the stop shows the digits. */
export const NUMBER_WORDS = new Map(('two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
  .map((w, i): [string, number] => [w, i + 2])).concat([['twice', 2], ['thrice', 3], ['dozen', 12], ['twenty', 20], ['thirty', 30], ['forty', 40], ['fifty', 50], ['sixty', 60],
  ['seventy', 70], ['eighty', 80], ['ninety', 90], ['hundred', 100], ['thousand', 1000], ['million', 1_000_000]]));
