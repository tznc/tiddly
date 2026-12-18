import Link from '@docusaurus/Link';
import {useState} from 'react';
import {entries} from './entries';
import styles from './styles.module.css';

export default function PluginIndex() {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase().replace(/^<\$|^\$(?!:)/, '').replace(/\s*\/?>$/, '');
  const matches = entries.filter(([name, slug, symbols]) =>
    [name, slug, slug === 'tiddlywiki-markdown' ? '$:/plugins/tiddlywiki/markdown' : '$:/plugins/' + slug, ...symbols]
      .some(value => value.toLowerCase().includes(term)),
  );

  return (
    <div className={styles.catalog}>
      <label htmlFor="plugin-query">Filter plugins and symbols</label>
      <input
        id="plugin-query"
        type="search"
        value={query}
        placeholder="Try action-settodo, Calendar or $:/tags/HomeWidget"
        onChange={event => setQuery(event.target.value)}
      />
      <div role="status" className={styles.count}>
        {matches.length === 0 ? 'No matches. Try part of a name or clear the search.' :
          matches.length === 1 ? '1 plugin' : matches.length + ' plugins'}
      </div>
      <ul aria-label="Plugin reference">
        {matches.map(([name, slug, symbols]) => (
          <li key={slug}>
            <Link to={'/docs/reference/plugins/' + slug + '/'}>{name}</Link>
            <div>{symbols.map(symbol => <code key={symbol}>{symbol}</code>)}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}
