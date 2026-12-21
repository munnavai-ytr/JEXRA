import { describe, expect, test } from 'bun:test';
import { CAST_LIST, getCastMember } from '../lib/shortkit/engine/cast/cast';
import { BUILTIN_CHARACTER_DEFS, toCastMember } from '../lib/shortkit/library';
import { renderCatalogText } from '../lib/shortkit/spec/catalog';

// updated in E3 (moves, framings, fx added)
const EXPECTED_CATALOG_TEXT =
  'SETS:\n- pirate-deck ["Pirate Deck", hours: afternoon/night/dawn]: Wooden ship deck at sea with mast, barrel, bow, and stern. Anchors: captain (Captain spot), deckhandFrom (Deckhand aft), deckhandTo (Deckhand mark), barrel (Deck barrel), barrelLid (Barrel lid), mast (Main mast), bow (Bow deck), stern (Stern quarter)\n- town-street ["Town Street", hours: afternoon/night]: Old cobbled street with bakery stoop, awning, bench, crates, and lanterns. Anchors: alleyStart (Alley entrance), shopLeft (Bakery stoop), center (Cobble center), cafeTable (Awning corner), bench (Lantern bench), crate (Market crates), crosswalk (Down street)\n- canyon-railway ["Canyon Railway", hours: afternoon/dawn]: Desert canyon station with platform, tracks, water tower, and signal post. Anchors: platform (Station platform), tracksLeft (Tracks west), tracksCenter (Tracks center), tracksRight (Tracks east), waterTower (Water tower), signalPost (Signal post), crateStack (Cargo stack)\n\nCAST:\n- captain: Navy coat, gold buttons, red sash, tricorn hat, big mustache\n- deckhand: Blue striped sailor shirt, yellow polka-dot bandana, bright smile\n- merchant: Olive tunic, cream apron, straw sun hat, mustache, warm smile\n- mechanic: Denim overalls over amber shirt, bandana, spiky hair, cheek smudge\n- detective: Camel trench coat, charcoal tricorn hat, calm half-lidded eyes\n- child: Smaller stature, yellow striped tee, red scarf, spiky chestnut hair\n- elder: Plum cardigan over cream tunic, teal sash, silver hair ponytail\n\nENUMS: framing=wide|medium|close|extreme|drone|ots; side=left|center|right; height=low|eye|high; move=push|pull|arcL|arcR|drift|shake|truckL|truckR|craneUp|craneDown|zoomIn|zoomOut|dutch|handheld|orbit|punch|dollyZoom; transition=cut|whip; acts=walk|point|look|turn|wave|nod|shakeHead|carry|shrug|thinking|handsOnHips|armsCrossed|clap|cheer|salute|bow|pointForward|beckon|facepalm|panic|jumpBack|laugh|angryFist|cry|freezeShock|dizzy|push|pull|pressButton|crouch|duck|fallBack|trip|diveCover|getUp; fx=flash|impact|speedLines|focusVignette|glow|dust|sparks|splash|smoke|confetti|explosion|rain|gradeWarm|gradeCold|gradeDanger|gradeNight\nACTS EXPRESSIVE: shrug (palms out), thinking (hand raised), handsOnHips (confident superhero), armsCrossed (folded arms), clap (looping applause), cheer (both arms raised), salute (crisp right-hand), bow (polite forward bow), pointForward (confident forward), beckon (come-here waving), facepalm (exasperated hand), panic (arms waving up), jumpBack (startled hop), laugh (shaking belly), angryFist (shaking a clenched), cry (hands wiping eyes), freezeShock (stiff wide-eyed), dizzy (wobbly circular)\nACTS BODY: push (brace stance), pull (lean backward), pressButton (reach forward), crouch (low stealthy), duck (quick reactive), fallBack (slip and topple), trip (stumble forward), diveCover (short forward dive), getUp (push up)\nwalk can take "style": run|sneak|crawl.\nCAMERA NOTES: extreme (tight face reaction), drone (high wide opener), ots (over-shoulder convo (needs from)), truckL/R (sideways slide), craneUp/Down (rise/drop), zoomIn/Out (lens tighten/widen), dutch (tilted unease), handheld (subtle raw sway), orbit (wide sweep), punch (fast snap-in), dollyZoom (vertigo shock).\nFX NOTES: flash (quick white impact), impact (comic starburst), speedLines (radial anime), focusVignette (dramatic dark ring), glow (soft radial light), dust (low billowing sand), sparks (hot bright streaks), splash (arcing water), smoke (drifting grey), confetti (colorful fluttering), explosion (flash core), rain (slanted falling), gradeWarm (golden sunset tint), gradeCold (crisp blue tint), gradeDanger (crimson wash), gradeNight (deep indigo).';

describe('labBuiltinParity', () => {
  test('every builtin CharacterDef converts cleanly to deep-equal original CastMember', () => {
    expect(BUILTIN_CHARACTER_DEFS.map((d) => d.id)).toEqual(CAST_LIST.map((c) => c.id));
    for (const def of BUILTIN_CHARACTER_DEFS) {
      const orig = getCastMember(def.id);
      const converted = toCastMember(def);
      expect(converted).toEqual(orig);
      expect(def.style).toBe(orig.style);
      expect(def.face).toBe(orig.face);
    }
  });

  test('renderCatalogText() output remains byte-identical', () => {
    expect(renderCatalogText()).toBe(EXPECTED_CATALOG_TEXT);
  });
});
