import { VideoTemplate } from './types';

export const VIDEO_TEMPLATES: VideoTemplate[] = [
  {
    id: 'cinematic-launch',
    title: 'Cinematic Product Reveal',
    subtitle: 'Dramatic studio lighting with slow-motion macro transitions',
    category: 'Commercial',
    aspect: '16:9',
    duration: '30s',
    mode: 'idea',
    starterContent:
      'A sleek matte-black hardware device emerging from subtle golden rim lighting in a quiet architectural studio. Smooth macro pans reveal brushed aluminum edges and precision dials before settling on a crisp hero silhouette.',
    gradientClass: 'from-[#1f1c14] via-[#131722] to-[#0d1526]',
    accentHex: '#F5C451',
  },
  {
    id: 'founder-reel',
    title: 'Founder Story Vertical',
    subtitle: 'Fast-paced narrative hook built for vertical social feeds',
    category: 'Storytelling',
    aspect: '9:16',
    duration: '30s',
    mode: 'script',
    starterContent:
      '[0:00-0:04] HOOK: Most creators spend six hours editing sixty seconds of video.\n[0:04-0:15] CONFLICT: Show late-night timeline clutter melting into a single focused studio canvas.\n[0:15-0:30] RESOLUTION: Crisp visual scenes assemble automatically from one clean prompt.',
    gradientClass: 'from-[#182032] via-[#111520] to-[#1d1912]',
    accentHex: '#60A5FA',
  },
  {
    id: 'editorial-essay',
    title: 'Midnight Documentary Essay',
    subtitle: 'Atmospheric b-roll pacing with calm voiceover cadence',
    category: 'Editorial',
    aspect: '16:9',
    duration: '60s',
    mode: 'script',
    starterContent:
      'Scene 1: Rain-slicked city street at dusk, warm amber streetlamps reflecting on asphalt.\nScene 2: Wide shot of an empty observatory dome opening to a clear night sky.\nNarration: Every breakthrough begins in the quiet hours before dawn.',
    gradientClass: 'from-[#111827] via-[#0f172a] to-[#1e1b18]',
    accentHex: '#93C5FD',
  },
  {
    id: 'square-showcase',
    title: 'Minimalist App Showcase',
    subtitle: 'Clean square framing ideal for feeds and launch posts',
    category: 'Product',
    aspect: '1:1',
    duration: '15s',
    mode: 'idea',
    starterContent:
      'Minimalist floating glass interface cards sliding smoothly into alignment over an obsidian slate backdrop, accented with warm gold highlights and crisp geometric motion.',
    gradientClass: 'from-[#1b1a17] via-[#16181f] to-[#121a28]',
    accentHex: '#FBBF24',
  },
  {
    id: 'portrait-lookbook',
    title: 'Architectural Lookbook',
    subtitle: '4:5 vertical framing for design, fashion, and spatial reels',
    category: 'Design',
    aspect: '4:5',
    duration: '15s',
    mode: 'idea',
    starterContent:
      'Sunlit travertine gallery interior with sharp afternoon shadows moving across raw concrete arches and sculptural bronze forms. Slow dolly-in camera movement.',
    gradientClass: 'from-[#221d15] via-[#17181d] to-[#131924]',
    accentHex: '#EAB308',
  },
  {
    id: 'concept-explainer',
    title: '60s Concept Explainer',
    subtitle: 'Structured three-act breakdown for complex ideas',
    category: 'Education',
    aspect: '9:16',
    duration: '60s',
    mode: 'script',
    starterContent:
      'ACT 1 (The Question): Why do light waves bend around gravity?\nACT 2 (Visual Metaphor): A glowing golden grid curving smoothly beneath a dark celestial sphere.\nACT 3 (Takeaway): Space-time geometry guides every photon across the cosmos.',
    gradientClass: 'from-[#10192b] via-[#151821] to-[#1e1a12]',
    accentHex: '#60A5FA',
  },
];
