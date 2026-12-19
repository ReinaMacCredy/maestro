import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

export default defineConfig({
  site: 'https://maestro.maccredyreina.me',
  base: '/',
  integrations: [
    starlight({
      title: 'maestro',
      customCss: ['./src/styles/custom.css'],
      editLink: {
        baseUrl: 'https://github.com/ReinaMacCredy/maestro/edit/main/site/',
      },
      social: [
        {
          icon: 'github',
          label: 'GitHub',
          href: 'https://github.com/ReinaMacCredy/maestro',
        },
      ],
      sidebar: [
        {
          label: 'Getting started',
          items: [
            { label: 'Overview', slug: 'index' },
            { label: 'Install', slug: 'getting-started/install' },
            { label: 'Quick start', slug: 'getting-started/quick-start' },
          ],
        },
        {
          label: 'Concepts',
          items: [
            { label: 'Artifacts and trackers', slug: 'concepts/artifacts-and-trackers' },
          ],
        },
        {
          label: 'Guides',
          items: [
            { label: 'Tell your agent', slug: 'guides/tell-your-agent' },
            { label: 'Work on another machine', slug: 'guides/another-machine' },
            { label: 'Coming from 0.131', slug: 'guides/migrate' },
          ],
        },
        { label: 'Why 1.0 and what was measured', slug: 'why-1-0' },
        {
          label: 'Reference',
          items: [{ label: 'CLI', slug: 'reference/cli' }],
        },
        { label: 'Troubleshooting', slug: 'troubleshooting' },
      ],
    }),
  ],
});
