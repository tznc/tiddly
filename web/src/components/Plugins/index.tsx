import Link from "@docusaurus/Link";
import { useColorMode } from "@docusaurus/theme-common";
import useBaseUrl from "@docusaurus/useBaseUrl";
import ThemedImage from "@theme/ThemedImage";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { SHOWCASE } from "../../lib/plugin-showcase";
import Section from "../Section";
import styles from "./styles.module.css";

const DWELL_MS = 5000;
const at = (index: number) => (index + SHOWCASE.length) % SHOWCASE.length;

// Every built-in plugin: a strip of tabs over one details pane. The strip moves on by
// itself until the reader touches it, and only while the pane is on screen.
export default function Plugins(): ReactNode {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const strip = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const images = useBaseUrl("/img/plugins/");
  const { colorMode } = useColorMode();
  const plugin = SHOWCASE[index]!;
  const next = SHOWCASE[at(index + 1)]!.slug;

  useEffect(() => setPlaying(!window.matchMedia("(prefers-reduced-motion: reduce)").matches), []);

  useEffect(() => {
    if (!playing) return;
    let visible = false;
    const observer = new IntersectionObserver(([entry]) => (visible = entry!.isIntersecting), { threshold: 0.4 });
    observer.observe(pane.current!);
    const timer = setInterval(() => {
      // Someone who points at the pane is reading it.
      if (visible && !document.hidden && !pane.current!.matches(":hover")) setIndex((i) => at(i + 1));
    }, DWELL_MS);
    return () => {
      clearInterval(timer);
      observer.disconnect();
    };
  }, [playing]);

  // Bring the selected tab to the middle of the strip. scrollIntoView would move the page too.
  useEffect(() => {
    const tab = strip.current!.children[index] as HTMLElement;
    strip.current!.scrollTo({ left: tab.offsetLeft - (strip.current!.clientWidth - tab.offsetWidth) / 2 });
  }, [index]);

  useEffect(() => {
    if (playing) new Image().src = `${images}${next}-${colorMode}.webp`;
  }, [playing, images, next, colorMode]);

  const stop = () => setPlaying(false);
  const onKeyDown = (event: KeyboardEvent) => {
    const to = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: -1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    setIndex(at(to));
    (strip.current!.children[at(to)] as HTMLElement).focus({ preventScroll: true });
  };

  return (
    <Section id="plugins" className={styles.section} surface>
      <div className={styles.head}>
        <div>
          <h2>{SHOWCASE.length} plugins, built in</h2>
          <p>
            Turn each one on or off for your wiki. The ones marked Preview are off until you turn them on in Settings.{" "}
            <Link to="/docs/reference/plugins/">See the plugin reference</Link>
          </p>
        </div>
        <button type="button" className={styles.toggle} onClick={() => setPlaying(!playing)}>
          {playing ? "Pause" : "Play"}
        </button>
      </div>
      <div onPointerDown={stop} onKeyDown={stop} onWheel={(event) => event.deltaX !== 0 && stop()}>
        <div ref={strip} className={styles.strip} role="tablist" aria-label="Built-in plugins" onKeyDown={onKeyDown}>
          {SHOWCASE.map(({ slug, name, preview }, i) => (
            <button
              key={slug}
              id={`tab-${slug}`}
              type="button"
              role="tab"
              aria-selected={i === index}
              aria-controls="plugin-pane"
              tabIndex={i === index ? 0 : -1}
              className={styles.tab}
              onClick={() => {
                stop();
                setIndex(i);
              }}
            >
              {name} {preview ? <span className={styles.preview}>Preview</span> : null}
            </button>
          ))}
        </div>
        <div ref={pane} id="plugin-pane" role="tabpanel" aria-labelledby={`tab-${plugin.slug}`} className={styles.pane}>
          <div className={styles.texts}>
            {/* All of them share one grid cell, so the pane keeps its height as it moves on. */}
            {SHOWCASE.map(({ slug, name, lead, features, preview }) => (
              <div key={slug} className={slug === plugin.slug ? styles.text : styles.hidden}>
                <h3>
                  {name} {preview ? <span className={styles.preview}>Preview</span> : null}
                </h3>
                <p>{lead}</p>
                <ul>
                  {features.map((feature) => (
                    <li key={feature}>{feature}</li>
                  ))}
                </ul>
                <Link to={`/docs/reference/plugins/${slug}/`}>{name} reference</Link>
              </div>
            ))}
          </div>
          <ThemedImage
            key={plugin.slug}
            className={styles.shot}
            alt={`${plugin.name} in Tiddly`}
            width={1400}
            height={880}
            loading="lazy"
            sources={{ light: `${images}${plugin.slug}-light.webp`, dark: `${images}${plugin.slug}-dark.webp` }}
          />
        </div>
      </div>
    </Section>
  );
}
