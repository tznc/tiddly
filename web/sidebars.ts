import type {SidebarsConfig} from '@docusaurus/plugin-content-docs';

const sidebars: SidebarsConfig = {
  docsSidebar: [
    {type: 'doc', id: 'intro', label: 'Overview'},
    {type: 'category', label: 'Getting started', collapsed: false, items: ['getting-started/installation']},
    {type: 'category', label: 'Concepts', collapsed: false, items: ['concepts/wiki-folders', 'concepts/themes']},
  ],
};

export default sidebars;
