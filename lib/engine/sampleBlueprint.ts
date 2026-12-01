import { BlueprintDocument } from './types';

export const SAMPLE_YOUTUBE_BLUEPRINT: BlueprintDocument = {
  t: 'How to Create a YouTube Channel',
  lang: 'en',
  look: 'midnight',
  shots: [
    {
      k: 'hook',
      say: 'Launch a standout video channel in five focused minutes.',
      tree: {
        n: 'stack',
        p: { gap: 0.025, align: 'center' },
        c: [
          { n: 'badge', p: { text: 'CREATOR GUIDE' } },
          { n: 'title', p: { text: 'Start your **channel** right', size: 'xl' } },
          {
            n: 'line-chart',
            p: { title: 'First 90 Days Reach', points: [10, 28, 52, 86, 140], endLabel: '+140%' },
          },
        ],
      },
    },
    {
      k: 'ui-demo',
      say: 'Open Studio and tap Customize Channel to set your brand identity.',
      tree: {
        n: 'browser',
        p: { url: 'studio.creator.app/channel' },
        c: [
          {
            n: 'profile',
            id: 'chan_prof',
            p: {
              title: 'Tech Daily',
              handle: '@techdaily · Ready to launch',
              button: 'Customize Channel',
            },
          },
          {
            n: 'button',
            id: 'create_btn',
            p: { label: 'Open Studio' },
          },
        ],
      },
      fx: [
        { t: 0.9, to: 'create_btn', act: 'click' },
        { t: 0.85, focus: 'create_btn', zoom: 1.65 },
      ],
    },
    {
      k: 'ui-demo',
      say: 'Pick a short, memorable handle that viewers can spell easily.',
      tree: {
        n: 'browser',
        p: { url: 'studio.creator.app/setup' },
        c: [
          { n: 'app-bar', p: { title: 'Channel Setup', icon: 'user' } },
          { n: 'input', id: 'handle_in', p: { label: 'Handle', placeholder: '@yourname' } },
          { n: 'button', id: 'save_btn', p: { label: 'Save Handle' } },
        ],
      },
      fx: [
        { t: 0.55, to: 'handle_in', act: 'type', text: '@TechDaily' },
        { t: 1.8, to: 'save_btn', act: 'click' },
        { t: 1.7, focus: 'save_btn', zoom: 1.6 },
      ],
    },
    {
      k: 'steps',
      say: 'Follow three core steps before uploading your first video.',
      tree: {
        n: 'stack',
        p: { gap: 0.025 },
        c: [
          { n: 'title', p: { text: '**Three** launch steps', size: 'md' } },
          {
            n: 'steps',
            p: {
              items: [
                { title: 'Choose one topic', desc: 'Serve a clear audience' },
                { title: 'Design clean banner', desc: 'Readable on phones' },
                { title: 'Write channel bio', desc: 'Explain the value' },
              ],
            },
          },
        ],
      },
    },
    {
      k: 'ui-demo',
      say: 'Preview your mobile channel banner so key text stays centered.',
      tree: {
        n: 'phone',
        c: [
          { n: 'app-bar', p: { title: 'Mobile Preview', icon: 'play' } },
          {
            n: 'banner',
            id: 'banner_preview',
            p: { title: 'Tech Daily', subtitle: 'Weekly 3-Min Guides' },
          },
          { n: 'notification', p: { title: 'Banner Saved', text: 'Looks sharp on mobile' } },
        ],
      },
      fx: [
        { t: 0.85, to: 'banner_preview', act: 'click' },
        { t: 0.8, focus: 'banner_preview', zoom: 1.5 },
      ],
    },
    {
      k: 'compare',
      say: 'Strong thumbnails use one clear subject and three bold words.',
      tree: {
        n: 'stack',
        p: { gap: 0.025 },
        c: [
          { n: 'title', p: { text: 'Design for **clicks**', size: 'md' } },
          {
            n: 'thumbnail-compare',
            p: {
              left: { title: 'Crowded & Tiny Text' },
              right: { title: 'Bold Subject + 3 Words' },
            },
          },
        ],
      },
    },
    {
      k: 'stat',
      say: 'Clear thumbnails and titles drive three times more clicks.',
      tree: {
        n: 'stack',
        p: { gap: 0.025, align: 'center' },
        c: [
          { n: 'badge', p: { text: 'CTR BOOST' } },
          { n: 'number', p: { value: 3, suffix: 'x', label: 'Higher Click-Through Rate' } },
        ],
      },
    },
    {
      k: 'checklist',
      say: 'Run this quick checklist before pressing publish.',
      tree: {
        n: 'stack',
        p: { gap: 0.025 },
        c: [
          { n: 'title', p: { text: 'Pre-Publish **Checklist**', size: 'md' } },
          {
            n: 'checklist',
            p: {
              items: [
                { text: 'Hook within 3 seconds' },
                { text: 'Crisp audio & captions' },
                { text: 'Custom high-contrast thumbnail' },
                { text: 'Single clear next action' },
              ],
            },
          },
        ],
      },
    },
    {
      k: 'timeline',
      say: 'Stay consistent across your first ninety days to build momentum.',
      tree: {
        n: 'stack',
        p: { gap: 0.03 },
        c: [
          { n: 'title', p: { text: 'Your **90-Day** Roadmap', size: 'md' } },
          {
            n: 'timeline',
            p: {
              items: [
                { label: 'Week 1', title: 'Publish #1' },
                { label: 'Month 1', title: '4 Videos' },
                { label: 'Month 3', title: 'Refine Winner' },
              ],
            },
          },
        ],
      },
    },
    {
      k: 'flow',
      say: 'Repeat one simple workflow every single week.',
      tree: {
        n: 'stack',
        p: { gap: 0.025 },
        c: [
          { n: 'title', p: { text: 'Weekly **Creator** Loop', size: 'md' } },
          { n: 'flow', p: { nodes: ['Idea', 'Hook', 'Edit', 'Publish'] } },
        ],
      },
    },
    {
      k: 'chart',
      say: 'Search and browse features bring the majority of early views.',
      tree: {
        n: 'bar-chart',
        p: {
          title: 'Early View Sources',
          items: [
            { label: 'External', value: 18, suffix: '%' },
            { label: 'Search', value: 44, suffix: '%' },
            { label: 'Suggested', value: 78, suffix: '%' },
          ],
        },
      },
    },
    {
      k: 'cta',
      say: 'Your channel is ready. Record your first hook and hit publish.',
      tree: {
        n: 'stack',
        p: { gap: 0.025, align: 'center' },
        c: [
          {
            n: 'art',
            p: {
              id: 'launch_badge',
              brief: 'play rocket launch badge',
              elements: [
                { type: 'circle', cx: 50, cy: 50, r: 38, fill: '#1C2233', stroke: '#F5C451', strokeWidth: 4, order: 0, anim: 'pulse' },
                { type: 'polygon', points: '42,33 70,50 42,67', fill: '#F5C451', order: 1, anim: 'float' },
              ],
            },
          },
          { n: 'title', p: { text: 'Publish your **first video**', size: 'lg' } },
          { n: 'badge', p: { text: 'START TODAY' } },
        ],
      },
    },
  ],
};
