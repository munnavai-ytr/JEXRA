/**
 * Single source of truth for the JEXRA built-in deterministic vector illustration catalog (`api.art`).
 * Contains lightweight metadata only (no DOM/browser code) so planner prompts, code validators,
 * storyboard checks, tests, and the sandbox runtime share identical canonical IDs, aspects, tags,
 * named anchors, and idle/pose capabilities.
 */

export type ArtCategory =
  | 'tech-security'
  | 'money-business'
  | 'transport-objects'
  | 'people-nature';

export interface ArtCatalogEntry {
  id: string;
  category: ArtCategory;
  tags: readonly string[];
  description: string;
  /** Width / height ratio inside the requested size box */
  aspect: number;
  anchors: readonly string[];
  idle: string;
  poses?: readonly string[];
}

export const ART_CATALOG_ENTRIES: readonly ArtCatalogEntry[] = [
  // =========================================================================
  // TECH & SECURITY (28)
  // =========================================================================
  {
    id: 'laptop',
    category: 'tech-security',
    tags: ['computer', 'dev', 'coding', 'screen', 'device', 'work'],
    description: 'Sleek open laptop with glowing screen bar & keyboard deck',
    aspect: 1.25,
    anchors: ['screenCenter', 'topEdge', 'keyboard', 'leftPort', 'rightPort'],
    idle: 'screen scan bar & status LED pulse',
    poses: ['idle', 'code', 'alert'],
  },
  {
    id: 'phone',
    category: 'tech-security',
    tags: ['mobile', 'smartphone', 'app', 'device', 'ui'],
    description: 'Modern smartphone with notched display & live card rows',
    aspect: 0.62,
    anchors: ['screenCenter', 'topBezel', 'bottomBar', 'leftEdge', 'rightEdge'],
    idle: 'notification shimmer & signal indicator',
    poses: ['idle', 'notify', 'alert'],
  },
  {
    id: 'tablet',
    category: 'tech-security',
    tags: ['ipad', 'screen', 'dashboard', 'device', 'touch'],
    description: 'Wide-bezel tablet showing dashboard grid and stylus accent',
    aspect: 1.22,
    anchors: ['screenCenter', 'topEdge', 'stylusTip', 'bottomEdge'],
    idle: 'dashboard bar breathing & cursor sweep',
  },
  {
    id: 'server-rack',
    category: 'tech-security',
    tags: ['server', 'hosting', 'datacenter', 'backend', 'rack', 'infra'],
    description: 'Multi-bay server rack tower with drive blades & activity LEDs',
    aspect: 0.78,
    anchors: ['topBay', 'midBay', 'bottomBay', 'ledColumn', 'topCap'],
    idle: 'sequential rack LED blink & fan pulse',
    poses: ['idle', 'alert'],
  },
  {
    id: 'database',
    category: 'tech-security',
    tags: ['db', 'sql', 'storage', 'data', 'cylinder', 'warehouse'],
    description: 'Stacked cylindrical database tiers with data access ring',
    aspect: 0.86,
    anchors: ['topCap', 'midTier', 'bottomTier', 'statusDot'],
    idle: 'tier highlight sweep & sync pulse',
  },
  {
    id: 'cloud',
    category: 'tech-security',
    tags: ['saas', 'internet', 'sync', 'hosting', 'sky', 'upload'],
    description: 'Layered soft geometric cloud with upward sync core',
    aspect: 1.38,
    anchors: ['center', 'topPeak', 'bottomBase', 'leftLobe', 'rightLobe'],
    idle: 'gentle float & inner sync glow',
  },
  {
    id: 'terminal-window',
    category: 'tech-security',
    tags: ['cli', 'console', 'command', 'shell', 'bash', 'codex', 'terminal'],
    description: 'Dark terminal window with traffic dots, prompt chevron & cursor',
    aspect: 1.28,
    anchors: ['titleBar', 'prompt', 'cursor', 'outputArea', 'topRight'],
    idle: 'blinking cursor & typing bar progress',
    poses: ['idle', 'run', 'warn'],
  },
  {
    id: 'code-file',
    category: 'tech-security',
    tags: ['script', 'source', 'file', 'document', 'syntax', 'js', 'ts'],
    description: 'Folded-corner source code file with syntax lines & angle brackets',
    aspect: 0.84,
    anchors: ['badge', 'foldCorner', 'center', 'bottomEdge'],
    idle: 'line scan highlight',
  },
  {
    id: 'folder-repository',
    category: 'tech-security',
    tags: ['repo', 'git', 'project', 'directory', 'archive', 'folder'],
    description: 'Repository folder tab housing stacked code cards & branch emblem',
    aspect: 1.2,
    anchors: ['tab', 'frontPlate', 'center', 'topRight'],
    idle: 'card peek & repo badge pulse',
  },
  {
    id: 'git-branch',
    category: 'tech-security',
    tags: ['git', 'version', 'merge', 'commit', 'workflow', 'branch'],
    description: 'Connected main & feature branch track with glowing commit nodes',
    aspect: 0.92,
    anchors: ['rootNode', 'branchNode', 'mergeNode', 'headNode'],
    idle: 'commit pulse traveling along branch curve',
  },
  {
    id: 'chip',
    category: 'tech-security',
    tags: ['cpu', 'processor', 'hardware', 'silicon', 'ai', 'microchip'],
    description: 'Silicon processor die with gold pins & neural core traces',
    aspect: 1.0,
    anchors: ['core', 'topPins', 'bottomPins', 'leftPins', 'rightPins'],
    idle: 'core trace energy pulse',
  },
  {
    id: 'robot-ai-core',
    category: 'tech-security',
    tags: ['ai', 'bot', 'agent', 'assistant', 'llm', 'neural', 'robot'],
    description: 'Expressive AI bot core head with visor eyes & orbital antenna',
    aspect: 1.0,
    anchors: ['antennaTip', 'visor', 'leftEye', 'rightEye', 'chin'],
    idle: 'antenna beacon & visor eye scan',
    poses: ['idle', 'scan', 'alert'],
  },
  {
    id: 'gear',
    category: 'tech-security',
    tags: ['settings', 'config', 'engine', 'automation', 'system', 'cog'],
    description: 'Precision machined 8-tooth gear with dual concentric hub',
    aspect: 1.0,
    anchors: ['center', 'topTooth', 'rightTooth', 'rim'],
    idle: 'smooth continuous rotation',
  },
  {
    id: 'shield',
    category: 'tech-security',
    tags: ['security', 'protection', 'defense', 'cyber', 'guard', 'safe'],
    description: 'Faceted metallic security shield with vertical specular split',
    aspect: 0.88,
    anchors: ['topPeak', 'center', 'bottomTip', 'leftWing', 'rightWing'],
    idle: 'diagonal specular sheen sweep',
    poses: ['idle', 'scan', 'alert'],
  },
  {
    id: 'shield-check',
    category: 'tech-security',
    tags: ['verified', 'trusted', 'audit', 'passed', 'secure', 'approved'],
    description: 'Verified security shield crowned with bold check emblem',
    aspect: 0.88,
    anchors: ['topPeak', 'checkCenter', 'bottomTip', 'badge'],
    idle: 'verification aura pulse & sheen',
  },
  {
    id: 'lock',
    category: 'tech-security',
    tags: ['password', 'encrypt', 'privacy', 'auth', 'vault', 'closed'],
    description: 'Heavy bevel padlock with steel shackle & glowing keyhole',
    aspect: 0.84,
    anchors: ['shackleTop', 'keyhole', 'bodyCenter', 'bottomEdge'],
    idle: 'keyhole glow pulse (supports open 0..1 pose)',
    poses: ['closed', 'open'],
  },
  {
    id: 'unlock',
    category: 'tech-security',
    tags: ['open', 'access', 'breach', 'decrypted', 'unprotected', 'exposed'],
    description: 'Released padlock with raised shackle & open status glow',
    aspect: 0.86,
    anchors: ['shackleTop', 'keyhole', 'bodyCenter', 'gap'],
    idle: 'shackle micro-bounce & keyhole pulse',
  },
  {
    id: 'key',
    category: 'tech-security',
    tags: ['token', 'byok', 'api', 'credential', 'secret', 'access'],
    description: 'Precision brass/gold cryptographic key with notched bit',
    aspect: 1.38,
    anchors: ['bow', 'shaftMid', 'teeth', 'tip'],
    idle: 'gentle tilt & metallic glint',
  },
  {
    id: 'bug',
    category: 'tech-security',
    tags: ['vulnerability', 'error', 'defect', 'malware', 'issue', 'glitch'],
    description: 'Segmented cyber bug with antennae & articulated legs',
    aspect: 1.0,
    anchors: ['head', 'carapace', 'leftLeg', 'rightLeg', 'tail'],
    idle: 'leg wiggle & warning carapace pulse',
    poses: ['idle', 'alert'],
  },
  {
    id: 'magnifier',
    category: 'tech-security',
    tags: ['search', 'audit', 'inspect', 'scan', 'review', 'find'],
    description: 'Glass inspection lens with angled grip & internal scan beam',
    aspect: 1.0,
    anchors: ['lensCenter', 'lensTop', 'handleTip', 'rim'],
    idle: 'orbital search drift & lens reflection sweep',
  },
  {
    id: 'warning-triangle',
    category: 'tech-security',
    tags: ['alert', 'danger', 'risk', 'caution', 'critical', 'error'],
    description: 'Beveled hazard triangle with exclamation mark & beacon pulse',
    aspect: 1.08,
    anchors: ['apex', 'center', 'bottomEdge', 'leftCorner', 'rightCorner'],
    idle: 'outer hazard halo pulse',
  },
  {
    id: 'check-badge',
    category: 'tech-security',
    tags: ['success', 'done', 'valid', 'pass', 'safe', 'ok'],
    description: 'Rosette verification badge with crisp animated checkmark',
    aspect: 1.0,
    anchors: ['center', 'topEdge', 'bottomEdge', 'rightEdge'],
    idle: 'gentle badge pulse & highlight',
  },
  {
    id: 'cross-badge',
    category: 'tech-security',
    tags: ['fail', 'blocked', 'reject', 'wrong', 'denied', 'error'],
    description: 'Crimson octagonal rejection badge with bold cross mark',
    aspect: 1.0,
    anchors: ['center', 'topEdge', 'bottomEdge', 'rightEdge'],
    idle: 'alert pulse',
  },
  {
    id: 'document-report',
    category: 'tech-security',
    tags: ['report', 'audit', 'summary', 'pdf', 'brief', 'findings'],
    description: 'Structured audit sheet with header bar, lines & status seal',
    aspect: 0.84,
    anchors: ['header', 'seal', 'bodyCenter', 'bottomEdge'],
    idle: 'scan bar & status seal pulse',
    poses: ['idle', 'check', 'warn'],
  },
  {
    id: 'firewall',
    category: 'tech-security',
    tags: ['network', 'wall', 'defense', 'filter', 'block', 'security'],
    description: 'Interlocking cyber brick barrier with active defense shield',
    aspect: 1.24,
    anchors: ['topEdge', 'center', 'leftSide', 'rightSide'],
    idle: 'barrier energy sweep across courses',
  },
  {
    id: 'network-nodes',
    category: 'tech-security',
    tags: ['mesh', 'cluster', 'graph', 'connected', 'nodes', 'distributed'],
    description: 'Hub-and-spoke node topology with traveling data packets',
    aspect: 1.15,
    anchors: ['hub', 'topNode', 'leftNode', 'rightNode', 'bottomNode'],
    idle: 'packets orbiting & traversing edges',
  },
  {
    id: 'wifi',
    category: 'tech-security',
    tags: ['wireless', 'signal', 'online', 'internet', 'connection', 'radio'],
    description: 'Triple concentric wireless signal arcs over emitter node',
    aspect: 1.2,
    anchors: ['emitter', 'innerArc', 'midArc', 'outerArc'],
    idle: 'sequential outward wave illumination',
  },
  {
    id: 'camera',
    category: 'tech-security',
    tags: ['video', 'photo', 'lens', 'record', 'studio', 'media'],
    description: 'Pro studio camera housing with multi-ring optical glass lens',
    aspect: 1.24,
    anchors: ['lensCenter', 'recDot', 'topHotshoe', 'bottomBase'],
    idle: 'REC indicator blink & iris ring shimmer',
  },

  // =========================================================================
  // MONEY & BUSINESS (8)
  // =========================================================================
  {
    id: 'coin-token',
    category: 'money-business',
    tags: ['money', 'coin', 'token', 'cost', 'currency', 'crypto', 'fee'],
    description: 'Embossed gold coin/token with rim bevel & star emblem',
    aspect: 1.0,
    anchors: ['center', 'topRim', 'bottomRim', 'leftRim', 'rightRim'],
    idle: '3D width coin shimmer & glint',
  },
  {
    id: 'wallet',
    category: 'money-business',
    tags: ['budget', 'payment', 'card', 'savings', 'finance', 'spend'],
    description: 'Stitched leather/digital wallet with protruding card & clasp',
    aspect: 1.2,
    anchors: ['clasp', 'cardTop', 'center', 'bottomEdge'],
    idle: 'card peek & clasp gleam',
  },
  {
    id: 'gauge-meter',
    category: 'money-business',
    tags: ['speed', 'limit', 'quota', 'usage', 'meter', 'fuel', 'metric'],
    description: 'Semicircular dial gauge with colored arc zones & live needle',
    aspect: 1.32,
    anchors: ['pivot', 'needleTip', 'lowZone', 'highZone', 'readout'],
    idle: 'live needle sweep & overflow pulse',
    poses: ['idle', 'overflow'],
  },
  {
    id: 'price-tag',
    category: 'money-business',
    tags: ['price', 'cost', 'discount', 'offer', 'sale', 'tag'],
    description: 'Angled retail price tag with reinforced eyelet & ribbon loop',
    aspect: 1.15,
    anchors: ['eyelet', 'center', 'tip', 'badge'],
    idle: 'gentle pendulum sway & gleam',
  },
  {
    id: 'bar-chart',
    category: 'money-business',
    tags: ['analytics', 'growth', 'stats', 'metrics', 'chart', 'roi'],
    description: 'Rising 4-column bar chart with trend arrow & baseline grid',
    aspect: 1.22,
    anchors: ['bar1Top', 'bar2Top', 'bar3Top', 'bar4Top', 'baseline'],
    idle: 'smooth column breathing & trend arrow glow',
  },
  {
    id: 'cart',
    category: 'money-business',
    tags: ['ecommerce', 'shop', 'buy', 'checkout', 'order', 'retail'],
    description: 'Angled shopping cart basket with rolling caster wheels',
    aspect: 1.18,
    anchors: ['basketCenter', 'handle', 'frontWheel', 'rearWheel'],
    idle: 'rolling wheels & slight basket bounce',
  },
  {
    id: 'building',
    category: 'money-business',
    tags: ['company', 'enterprise', 'office', 'startup', 'bank', 'hq'],
    description: 'Architectural tower facade with lit window matrix & entrance',
    aspect: 0.88,
    anchors: ['roof', 'facadeCenter', 'entrance', 'leftWing', 'rightWing'],
    idle: 'window lights shimmer subtly',
  },
  {
    id: 'briefcase',
    category: 'money-business',
    tags: ['business', 'work', 'job', 'career', 'corporate', 'portfolio'],
    description: 'Executive briefcase with curved handle & twin brass latches',
    aspect: 1.2,
    anchors: ['handle', 'claspLeft', 'claspRight', 'center'],
    idle: 'subtle carry bob & latch shine',
  },

  // =========================================================================
  // TRANSPORT & OBJECTS (12)
  // =========================================================================
  {
    id: 'motorcycle',
    category: 'transport-objects',
    tags: ['bike', 'motorbike', 'ride', 'engine', 'fuel', 'commute'],
    description: 'Sport-commuter motorcycle with spoked wheels, tank & headlight',
    aspect: 1.48,
    anchors: ['frontWheel', 'rearWheel', 'tank', 'headlight', 'seat', 'exhaust'],
    idle: 'spinning wheels, suspension bob & headlight cone pulse',
  },
  {
    id: 'car',
    category: 'transport-objects',
    tags: ['auto', 'vehicle', 'drive', 'ev', 'transport', 'sedan'],
    description: 'Sleek fastback coupe silhouette with cabin glass & twin wheels',
    aspect: 1.56,
    anchors: ['frontWheel', 'rearWheel', 'roof', 'headlight', 'taillight', 'hood'],
    idle: 'wheel spin, chassis suspension ripple & headlight beam',
  },
  {
    id: 'truck',
    category: 'transport-objects',
    tags: ['delivery', 'logistics', 'cargo', 'freight', 'shipping', 'van'],
    description: 'Box delivery truck with aerodynamic cab & twin cargo axles',
    aspect: 1.54,
    anchors: ['cargoCenter', 'cab', 'frontWheel', 'rearWheel', 'tailgate'],
    idle: 'wheel rotation & cargo bounce',
  },
  {
    id: 'fuel-pump',
    category: 'transport-objects',
    tags: ['petrol', 'gas', 'fuel', 'energy', 'station', 'refill', 'quota'],
    description: 'Fuel dispenser unit with digital meter window & curved hose nozzle',
    aspect: 0.94,
    anchors: ['display', 'nozzle', 'hoseLoop', 'bodyCenter', 'base'],
    idle: 'meter pulse & nozzle drop indicator',
    poses: ['idle', 'low', 'pour', 'full'],
  },
  {
    id: 'fuel-can',
    category: 'transport-objects',
    tags: ['jerrycan', 'petrol', 'gas', 'reserve', 'refill', 'fuel'],
    description: 'Ribbed reserve fuel jerrycan with angled pour spout & handle',
    aspect: 0.96,
    anchors: ['spout', 'handle', 'center', 'base'],
    idle: 'liquid level shimmer & spout droplet pulse',
    poses: ['idle', 'low', 'pour', 'full'],
  },
  {
    id: 'rocket',
    category: 'transport-objects',
    tags: ['launch', 'fast', 'growth', 'boost', 'startup', 'space'],
    description: 'Orbital rocket with porthole window, swept fins & thruster plume',
    aspect: 0.8,
    anchors: ['noseCone', 'porthole', 'leftFin', 'rightFin', 'exhaust'],
    idle: 'thruster flame flicker & micro launch vibration',
  },
  {
    id: 'lightbulb',
    category: 'transport-objects',
    tags: ['idea', 'insight', 'innovation', 'tip', 'smart', 'bright'],
    description: 'Glowing glass filament bulb with screw base & radial rays',
    aspect: 0.84,
    anchors: ['filament', 'topDome', 'base', 'leftRay', 'rightRay'],
    idle: 'warm filament bloom & ray pulse',
  },
  {
    id: 'calendar',
    category: 'transport-objects',
    tags: ['schedule', 'date', 'event', 'plan', 'day', 'timeline'],
    description: 'Ring-bound desk calendar page with date grid & highlighted day',
    aspect: 1.0,
    anchors: ['topRings', 'header', 'highlightDay', 'bottomEdge'],
    idle: 'highlighted day ring pulse',
  },
  {
    id: 'clock',
    category: 'transport-objects',
    tags: ['time', 'deadline', 'duration', 'speed', 'timer', 'wait'],
    description: 'Precision analog dial clock with sweeping hands & ticks',
    aspect: 1.0,
    anchors: ['center', 'topRim', 'rightRim', 'bottomRim', 'minuteHand'],
    idle: 'continuous second & minute hand sweep',
  },
  {
    id: 'mail',
    category: 'transport-objects',
    tags: ['email', 'message', 'inbox', 'newsletter', 'send', 'contact'],
    description: 'Crisp folded envelope with bevel flap & unread beacon',
    aspect: 1.32,
    anchors: ['flapTip', 'center', 'badge', 'bottomEdge'],
    idle: 'gentle float & notification badge pulse',
  },
  {
    id: 'globe',
    category: 'transport-objects',
    tags: ['world', 'global', 'earth', 'web', 'international', 'planet'],
    description: 'Meridian wireframe globe with orbital latitude lines',
    aspect: 1.0,
    anchors: ['center', 'northPole', 'southPole', 'eastRim', 'westRim'],
    idle: 'rotating meridian longitude phase',
  },
  {
    id: 'book',
    category: 'transport-objects',
    tags: ['learn', 'education', 'docs', 'manual', 'knowledge', 'guide'],
    description: 'Open hardcover manual with fanned pages & ribbon bookmark',
    aspect: 1.24,
    anchors: ['spine', 'leftPage', 'rightPage', 'bookmark'],
    idle: 'subtle page line shimmer & bookmark sway',
  },

  // =========================================================================
  // PEOPLE & NATURE (9)
  // =========================================================================
  {
    id: 'character',
    category: 'people-nature',
    tags: ['person', 'user', 'developer', 'human', 'avatar', 'presenter'],
    description: 'Stylized flat-vector person with articulated arms & expression poses',
    aspect: 0.78,
    anchors: ['head', 'handPoint', 'torso', 'leftHand', 'rightHand', 'feet'],
    idle: 'gentle breathing & pose-driven arm gesture',
    poses: ['idle', 'point', 'celebrate', 'worry'],
  },
  {
    id: 'people-group',
    category: 'people-nature',
    tags: ['team', 'users', 'community', 'audience', 'collaboration', 'crowd'],
    description: 'Trio of layered diverse user figures representing a team',
    aspect: 1.32,
    anchors: ['leaderHead', 'leftPerson', 'rightPerson', 'center'],
    idle: 'subtle staggered breathing motion',
  },
  {
    id: 'cow',
    category: 'people-nature',
    tags: ['farm', 'dairy', 'milk', 'agriculture', 'animal', 'village'],
    description: 'Friendly spotted dairy cow with horns, ears, bell & tail',
    aspect: 1.32,
    anchors: ['head', 'ear', 'bell', 'back', 'tail', 'hooves'],
    idle: 'head nod, ear twitch & tail swish',
  },
  {
    id: 'bird',
    category: 'people-nature',
    tags: ['flight', 'nature', 'freedom', 'sky', 'wing', 'twitter'],
    description: 'Streamlined flying songbird with flapping layered wing',
    aspect: 1.25,
    anchors: ['beak', 'eye', 'wingTip', 'tail', 'chest'],
    idle: 'rhythmic wing flap & glide bob',
  },
  {
    id: 'cat',
    category: 'people-nature',
    tags: ['pet', 'feline', 'animal', 'kitty', 'cute'],
    description: 'Seated stylized cat with pointed ears, whiskers & curled tail',
    aspect: 1.0,
    anchors: ['head', 'nose', 'leftEar', 'rightEar', 'tailTip'],
    idle: 'ear twitch, blink & swaying tail',
  },
  {
    id: 'dog',
    category: 'people-nature',
    tags: ['pet', 'canine', 'puppy', 'loyal', 'animal'],
    description: 'Alert friendly dog with floppy ear, collar tag & wagging tail',
    aspect: 1.18,
    anchors: ['nose', 'collar', 'ear', 'back', 'tailTip'],
    idle: 'happy tail wag & collar tag glint',
  },
  {
    id: 'fish',
    category: 'people-nature',
    tags: ['ocean', 'sea', 'aqua', 'water', 'swim', 'nature'],
    description: 'Vibrant streamlined fish with sweeping tail fin & rising bubbles',
    aspect: 1.34,
    anchors: ['mouth', 'eye', 'dorsalFin', 'tailFin'],
    idle: 'swimming undulation & rising bubbles',
  },
  {
    id: 'tree',
    category: 'people-nature',
    tags: ['nature', 'green', 'eco', 'growth', 'forest', 'sustainability'],
    description: 'Layered emerald canopy tree with sturdy forked trunk',
    aspect: 0.88,
    anchors: ['canopyTop', 'canopyCenter', 'trunk', 'base'],
    idle: 'gentle wind canopy sway',
  },
  {
    id: 'sun',
    category: 'people-nature',
    tags: ['morning', 'energy', 'solar', 'light', 'bright', 'warmth'],
    description: 'Radiant golden sun disc surrounded by rotating tapered rays',
    aspect: 1.0,
    anchors: ['center', 'topRay', 'rightRay', 'bottomRay', 'leftRay'],
    idle: 'rotating ray ring & warm corona pulse',
  },
] as const;

export const ART_CATALOG_IDS: readonly string[] = ART_CATALOG_ENTRIES.map((e) => e.id);

const CANONICAL_SET = new Set<string>(ART_CATALOG_IDS);

/**
 * Common synonyms / underscore forms mapped safely to canonical catalog IDs.
 */
export const ART_ALIAS_MAP: Record<string, string> = {
  // Tech & Security aliases
  computer: 'laptop',
  notebook: 'laptop',
  smartphone: 'phone',
  mobile: 'phone',
  ipad: 'tablet',
  server: 'server-rack',
  servers: 'server-rack',
  datacenter: 'server-rack',
  db: 'database',
  sql: 'database',
  storage: 'database',
  terminal: 'terminal-window',
  console: 'terminal-window',
  cli: 'terminal-window',
  shell: 'terminal-window',
  code: 'code-file',
  file: 'code-file',
  script: 'code-file',
  folder: 'folder-repository',
  repository: 'folder-repository',
  repo: 'folder-repository',
  git: 'git-branch',
  branch: 'git-branch',
  cpu: 'chip',
  processor: 'chip',
  microchip: 'chip',
  robot: 'robot-ai-core',
  ai: 'robot-ai-core',
  bot: 'robot-ai-core',
  cog: 'gear',
  settings: 'gear',
  verified: 'shield-check',
  padlock: 'lock',
  locked: 'lock',
  unlocked: 'unlock',
  openlock: 'unlock',
  apiKey: 'key',
  token: 'coin-token',
  coin: 'coin-token',
  virus: 'bug',
  search: 'magnifier',
  magnifyingGlass: 'magnifier',
  lens: 'magnifier',
  warning: 'warning-triangle',
  alert: 'warning-triangle',
  hazard: 'warning-triangle',
  check: 'check-badge',
  success: 'check-badge',
  cross: 'cross-badge',
  error: 'cross-badge',
  fail: 'cross-badge',
  document: 'document-report',
  report: 'document-report',
  audit: 'document-report',
  network: 'network-nodes',
  nodes: 'network-nodes',
  mesh: 'network-nodes',
  wireless: 'wifi',
  signal: 'wifi',
  video: 'camera',
  // Money & Business aliases
  gauge: 'gauge-meter',
  meter: 'gauge-meter',
  speedometer: 'gauge-meter',
  tag: 'price-tag',
  price: 'price-tag',
  chart: 'bar-chart',
  barchart: 'bar-chart',
  analytics: 'bar-chart',
  shoppingCart: 'cart',
  office: 'building',
  company: 'building',
  // Transport & Objects aliases
  motorbike: 'motorcycle',
  bike: 'motorcycle',
  sedan: 'car',
  vehicle: 'car',
  lorry: 'truck',
  delivery: 'truck',
  gasPump: 'fuel-pump',
  petrolPump: 'fuel-pump',
  fuel: 'fuel-pump',
  jerrycan: 'fuel-can',
  gasCan: 'fuel-can',
  bulb: 'lightbulb',
  idea: 'lightbulb',
  date: 'calendar',
  timer: 'clock',
  watch: 'clock',
  email: 'mail',
  envelope: 'mail',
  earth: 'globe',
  world: 'globe',
  manual: 'book',
  // People & Nature aliases
  person: 'character',
  human: 'character',
  user: 'character',
  developer: 'character',
  team: 'people-group',
  group: 'people-group',
  crowd: 'people-group',
  users: 'people-group',
  dairyCow: 'cow',
};

const ART_ALIAS_LOWER_MAP: Record<string, string> = Object.fromEntries(
  Object.entries(ART_ALIAS_MAP).map(([k, v]) => [k.toLowerCase(), v])
);

/**
 * Resolves a catalog art ID safely (case-insensitive, converts underscores/spaces to hyphens,
 * checks explicit aliases). Returns canonical catalog ID or `null` if not in catalog.
 */
export function resolveCatalogArtId(rawId: unknown): string | null {
  if (typeof rawId !== 'string') return null;
  const trimmed = rawId.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  if (CANONICAL_SET.has(lower)) return lower;

  const kebab = lower.replace(/[_\s]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  if (CANONICAL_SET.has(kebab)) return kebab;

  const compactLower = kebab.replace(/-/g, '');
  if (ART_ALIAS_MAP[trimmed]) return ART_ALIAS_MAP[trimmed];
  if (ART_ALIAS_LOWER_MAP[lower]) return ART_ALIAS_LOWER_MAP[lower];
  if (ART_ALIAS_LOWER_MAP[kebab]) return ART_ALIAS_LOWER_MAP[kebab];
  if (ART_ALIAS_LOWER_MAP[compactLower]) return ART_ALIAS_LOWER_MAP[compactLower];

  return null;
}

export function isCatalogArtId(rawId: unknown): boolean {
  return resolveCatalogArtId(rawId) !== null;
}

export function getCatalogArtEntry(rawId: unknown): ArtCatalogEntry | undefined {
  const resolved = resolveCatalogArtId(rawId);
  if (!resolved) return undefined;
  return ART_CATALOG_ENTRIES.find((e) => e.id === resolved);
}

/**
 * Finds the best built-in catalog subject match for a freeform subject string using
 * ID & tag keyword scoring. Useful for deterministic storyboard fallback when an uncatalogued
 * spec fails validation or when Fast mode encounters an uncatalogued hero.
 */
export function findBestCatalogMatchForSubject(subject: string): ArtCatalogEntry {
  const clean = (subject || '').toLowerCase().trim();
  if (!clean) return ART_CATALOG_ENTRIES[0];

  const direct = getCatalogArtEntry(clean);
  if (direct) return direct;

  const tokens = clean.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
  let bestEntry: ArtCatalogEntry = ART_CATALOG_ENTRIES[0];
  let bestScore = -1;

  for (const entry of ART_CATALOG_ENTRIES) {
    let score = 0;
    const idParts = entry.id.split('-');
    for (const tok of tokens) {
      if (entry.id === tok) score += 8;
      if (idParts.includes(tok)) score += 5;
      if (entry.tags.includes(tok)) score += 4;
      if (entry.description.toLowerCase().includes(tok)) score += 2;
      if (entry.tags.some((t) => t.includes(tok) || tok.includes(t))) score += 1.5;
    }
    if (score > bestScore) {
      bestScore = score;
      bestEntry = entry;
    }
  }

  return bestEntry;
}

/**
 * Compact prompt catalog summary (~id: tag1, tag2) for the Creative Director planner.
 * Never includes drawing code — only IDs, tags, and available pose keys.
 */
export function formatArtCatalogPromptSummary(): string {
  return ART_CATALOG_ENTRIES.map((e) => {
    const poseHint = e.poses && e.poses.length > 0 ? ` [poses:${e.poses.join('|')}]` : '';
    return `${e.id}: ${e.tags.slice(0, 4).join(',')}${poseHint}`;
  }).join('\n');
}
