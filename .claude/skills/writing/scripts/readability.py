#!/usr/bin/env python3
"""Heuristic prose checker for the `writing` skill: Orwell's six rules plus
ASD-STE100 Simplified Technical English discipline, with a small
tiddly/TiddlyWiki terminology check layered on top.

Dependency-free by design. Every check below is a heuristic, not a grammar
engine: it flags candidates for a human to judge, except for the small hard-
ban set (em dash, semicolon, ALL CAPS, Tier 1 words, sentences over the
length ceiling), which --strict treats as a failure.
"""
from __future__ import annotations

import argparse
import re
import sys
from dataclasses import dataclass, field

MAX_SENTENCE_WORDS = 25
LONG_WORD_SYLLABLES = 4
NOUN_CLUSTER_MIN = 4

TIER1 = {
    "leverage": "use",
    "leverages": "uses",
    "leveraging": "using",
    "utilize": "use",
    "utilizes": "uses",
    "utilizing": "using",
    "harness": "use",
    "seamless": "describe what it actually does",
    "seamlessly": "describe what it actually does",
    "robust": "describe what it actually does",
    "elegant": "describe what it actually does",
    "powerful": "describe what it actually does",
    "unlock": "enable",
    "unlocks": "enables",
    "empower": "let you",
    "empowers": "lets you",
    "supercharge": "improve",
    "elevate": "improve",
    "game-changer": "cut it, or state the concrete benefit",
    "game-changing": "cut it, or state the concrete benefit",
    "revolutionary": "cut it, or state the concrete benefit",
    "cutting-edge": "cut it",
    "state-of-the-art": "cut it",
    "lightning speed": "fast, or give a number",
    "blazing fast": "fast, or give a number",
    "bulletproof": "reliable, or state the guarantee",
    "rock-solid": "reliable, or state the guarantee",
    "unwavering": "reliable",
    "in order to": "to",
    "essentially": "cut it",
    "basically": "cut it",
    "fundamentally": "cut it",
    "a wide array of": "many, or list them",
    "a plethora of": "many, or list them",
    "myriad": "many",
    "delve": "cut, or use a plain verb",
    "dive deep": "cut, or use a plain verb",
    "uncover": "find, or a plain verb",
    "unleash": "cut, or use a plain verb",
    "foster": "build",
    "bolster": "increase",
    "streamline": "simplify",
    "underscore": "show",
    "showcase": "show",
    "multifaceted": "specific",
    "intricate": "detailed",
    "nuanced": "specific",
    "pivotal": "important, or cut",
    "testament": "rewrite plainly",
    "boasts": "has",
    "renowned for": "known for",
    "exemplifies": "shows",
}

TIER2 = {
    "crucial", "key", "vital", "significant", "essential", "comprehensive",
    "dynamic", "innovative", "optimize", "rich",
}

AI_TELLS = [
    (re.compile(r"\bit'?s not just\b", re.I), "antithesis scaffolding (\"it's not just X, it's Y\")"),
    (re.compile(r"\bnot only\b.{0,40}\bbut also\b", re.I), "antithesis scaffolding (\"not only X but also Y\")"),
    (re.compile(r"\bwhether you are\b", re.I), "encompassing opener"),
    (re.compile(r"^(furthermore|moreover|additionally)\b", re.I | re.M), "mechanical transition as sentence opener"),
    (re.compile(r"\bit'?s important to note that\b", re.I), "throat-clearing"),
    (re.compile(r"\bit'?s worth mentioning\b", re.I), "throat-clearing"),
    (re.compile(r"\bin today'?s (fast-paced|ever-evolving)\b", re.I), "scene-setting intro"),
    (re.compile(r"\b(studies show|users report|research suggests)\b", re.I), "vague attribution"),
    (re.compile(r"\b(serves as|stands as|represents a shift)\b", re.I), "copula avoidance (\"is\" is correct)"),
    (re.compile(r"[‘’“”]"), "curly quote (use straight quotes)"),
]

TERMINOLOGY = [
    (re.compile(r"\bTiddlywiki\b|\btiddly wiki\b", re.I), "TiddlyWiki"),
    (re.compile(r"\bsyncadapter\b", re.I), "syncadaptor"),
    (re.compile(r"(?<![`.\w])tauri(?![`.\w])"), "Tauri"),
    (re.compile(r"\bwidget-type\b", re.I), "module-type"),
]

PAST_PARTICIPLES = (
    r"(?:\w+ed|done|made|given|taken|written|seen|known|shown|built|sent|kept|held|"
    r"found|chosen|spoken|driven|broken|brought|bought|thought|caught|taught|run|"
    r"put|set|read|hit|cut|let|left|held|told|sold|held)"
)
PASSIVE_RE = re.compile(
    rf"\b(?:am|is|are|was|were|be|being|been)\s+{PAST_PARTICIPLES}\b", re.I
)
GERUND_OPENER_RE = re.compile(r"(?:^|(?<=[.!?]\s))([A-Z][a-z]+ing)\b")
STOPWORDS = {
    "a", "an", "the", "of", "to", "in", "for", "and", "or", "is", "are", "was",
    "were", "this", "that", "these", "those", "its", "their", "on", "at", "by",
    "with", "as", "it", "be", "been", "not", "your", "you", "we", "our",
}
# Common regular verbs missed by the auxiliary/modal check above. Not exhaustive —
# this heuristic has no real part-of-speech tagging, so it under- and over-flags;
# judge every hit.
COMMON_VERBS = {
    "bans", "ban", "hides", "hide", "targets", "target", "writes", "write",
    "calls", "call", "forwards", "forward", "shows", "show", "means", "mean",
    "requires", "require", "avoids", "avoid", "uses", "use", "keeps", "keep",
    "checks", "check", "breaks", "break", "cuts", "cut", "picks", "pick",
    "repeats", "repeat", "reads", "read", "aims", "aim", "works", "work",
    "needs", "need", "gives", "give", "lets", "let", "sets", "set", "gets",
    "get", "makes", "make", "takes", "take", "says", "say", "states", "state",
    "flags", "flag", "counts", "count", "splits", "split", "joins", "join",
    "follows", "follow", "mirrors", "mirror", "applies", "apply", "resolves",
    "resolve", "maps", "map", "defines", "define", "names", "name", "points",
    "point", "hits", "hit", "drops", "drop", "adds", "add", "sends", "send",
    "loads", "load", "boots", "boot", "runs", "run", "opens", "open",
    "closes", "close", "returns", "return", "renders", "render",
}


@dataclass
class Report:
    hard_fails: list[str] = field(default_factory=list)
    long_sentences: list[str] = field(default_factory=list)
    passive_hits: list[str] = field(default_factory=list)
    gerund_openers: list[str] = field(default_factory=list)
    noun_clusters: list[str] = field(default_factory=list)
    long_words: list[str] = field(default_factory=list)
    tier1_hits: list[str] = field(default_factory=list)
    tier2_hits: list[str] = field(default_factory=list)
    ai_tells: list[str] = field(default_factory=list)
    terminology_hits: list[str] = field(default_factory=list)
    flesch_reading_ease: float = 0.0
    flesch_kincaid_grade: float = 0.0


def mask_frontmatter_and_code(text: str) -> str:
    """Blank out YAML frontmatter and fenced/inline code, preserving line numbers
    and overall offsets so reported line numbers stay accurate."""
    lines = text.split("\n")
    out = list(lines)

    if lines and lines[0].strip() == "---":
        for i in range(1, len(lines)):
            if lines[i].strip() == "---":
                for j in range(0, i + 1):
                    out[j] = ""
                break

    in_fence = False
    for i, line in enumerate(out):
        if re.match(r"^\s*```", line):
            in_fence = not in_fence
            out[i] = ""
            continue
        if in_fence:
            out[i] = ""
            continue
        out[i] = re.sub(r"`[^`]*`", lambda m: " " * len(m.group(0)), line)

    return "\n".join(out)


def count_syllables(word: str) -> int:
    word = word.lower().strip(".,!?;:\"'()")
    if not word:
        return 0
    groups = re.findall(r"[aeiouy]+", word)
    count = len(groups)
    if word.endswith("e") and count > 1:
        count -= 1
    return max(count, 1)


def split_sentences(text: str) -> list[tuple[int, str]]:
    """Returns (approximate 1-based line number, sentence text) pairs."""
    results: list[tuple[int, str]] = []
    line_no = 1
    buf = ""
    buf_start_line = 1
    for ch in text:
        if ch == "\n":
            if buf.strip():
                buf += " "
            line_no += 1
            continue
        buf += ch
        if ch in ".!?" and buf.strip():
            results.append((buf_start_line, buf.strip()))
            buf = ""
            buf_start_line = line_no
    if buf.strip():
        results.append((buf_start_line, buf.strip()))
    return results


def find_noun_clusters(sentence: str) -> list[str]:
    words = re.findall(r"[A-Za-z][A-Za-z'-]*", sentence)
    clusters = []
    run: list[str] = []
    for w in words:
        lw = w.lower()
        looks_like_noun = (
            lw not in STOPWORDS
            and lw not in COMMON_VERBS
            and not lw.endswith("ly")
            and not re.match(r"^(is|are|was|were|has|have|had|do|does|did|can|will|would|should|must|may|might)$", lw)
        )
        if looks_like_noun:
            run.append(w)
        else:
            if len(run) >= NOUN_CLUSTER_MIN:
                clusters.append(" ".join(run))
            run = []
    if len(run) >= NOUN_CLUSTER_MIN:
        clusters.append(" ".join(run))
    return clusters


def flesch_scores(text: str) -> tuple[float, float]:
    sentences = [s for _, s in split_sentences(text)]
    words = re.findall(r"[A-Za-z]+", text)
    if not sentences or not words:
        return 0.0, 0.0
    syllables = sum(count_syllables(w) for w in words)
    n_sentences = len(sentences)
    n_words = len(words)
    words_per_sentence = n_words / n_sentences
    syllables_per_word = syllables / n_words
    ease = 206.835 - 1.015 * words_per_sentence - 84.6 * syllables_per_word
    grade = 0.39 * words_per_sentence + 11.8 * syllables_per_word - 15.59
    return round(ease, 1), round(grade, 1)


def analyze(text: str) -> Report:
    report = Report()
    masked = mask_frontmatter_and_code(text)

    report.flesch_reading_ease, report.flesch_kincaid_grade = flesch_scores(masked)

    for line_no, sentence in split_sentences(masked):
        word_count = len(re.findall(r"[A-Za-z']+", sentence))
        if word_count > MAX_SENTENCE_WORDS:
            report.long_sentences.append(f"line {line_no}: {word_count} words: {sentence[:100]}")

        for m in PASSIVE_RE.finditer(sentence):
            report.passive_hits.append(f"line {line_no}: \"{m.group(0)}\" in: {sentence[:100]}")

        for m in GERUND_OPENER_RE.finditer(sentence):
            report.gerund_openers.append(f"line {line_no}: \"{m.group(1)}\" opens: {sentence[:100]}")

        for cluster in find_noun_clusters(sentence):
            report.noun_clusters.append(f"line {line_no}: \"{cluster}\"")

    for word in re.findall(r"[A-Za-z]+", masked):
        if count_syllables(word) >= LONG_WORD_SYLLABLES and len(word) > 6:
            report.long_words.append(word)

    lowered = masked
    for phrase, suggestion in TIER1.items():
        for m in re.finditer(re.escape(phrase), lowered, re.I):
            line_no = masked[: m.start()].count("\n") + 1
            report.tier1_hits.append(f"line {line_no}: \"{phrase}\" -> {suggestion}")
            report.hard_fails.append(f"line {line_no}: Tier 1 word \"{phrase}\"")

    for word in TIER2:
        for m in re.finditer(rf"\b{re.escape(word)}\b", lowered, re.I):
            line_no = masked[: m.start()].count("\n") + 1
            report.tier2_hits.append(f"line {line_no}: \"{word}\"")

    for pattern, label in AI_TELLS:
        for m in pattern.finditer(masked):
            line_no = masked[: m.start()].count("\n") + 1
            report.ai_tells.append(f"line {line_no}: {label}: \"{m.group(0)}\"")
            if label.startswith("curly quote"):
                report.hard_fails.append(f"line {line_no}: curly quote")

    for pattern, canonical in TERMINOLOGY:
        for m in pattern.finditer(masked):
            line_no = masked[: m.start()].count("\n") + 1
            report.terminology_hits.append(
                f"line {line_no}: \"{m.group(0)}\" -> use \"{canonical}\""
            )

    for m in re.finditer(r"—", masked):
        line_no = masked[: m.start()].count("\n") + 1
        report.hard_fails.append(f"line {line_no}: em dash")

    for m in re.finditer(r";", masked):
        line_no = masked[: m.start()].count("\n") + 1
        report.hard_fails.append(f"line {line_no}: semicolon")

    for i, line in enumerate(masked.split("\n"), start=1):
        for word in re.findall(r"\b[A-Z]{4,}\b", line):
            report.hard_fails.append(f"line {i}: ALL CAPS word \"{word}\"")

    for line_no_str in [f.split(":")[0] for f in report.long_sentences]:
        pass  # long sentences are advisory by default; escalated in --strict via CLI flag below

    return report


def print_report(report: Report, path: str) -> None:
    print(f"=== {path} ===")
    print(f"Flesch Reading Ease: {report.flesch_reading_ease} (aim >= 50)")
    print(f"Flesch-Kincaid Grade: {report.flesch_kincaid_grade} (aim <= 12)")
    print()

    def section(title: str, items: list[str], limit: int = 20) -> None:
        if not items:
            return
        print(f"-- {title} ({len(items)}) --")
        for item in items[:limit]:
            print(f"  {item}")
        if len(items) > limit:
            print(f"  ... and {len(items) - limit} more")
        print()

    section("Hard bans", report.hard_fails)
    section(f"Long sentences (> {MAX_SENTENCE_WORDS} words)", report.long_sentences)
    section("Passive-voice candidates", report.passive_hits)
    section("Sentence-initial gerunds", report.gerund_openers)
    section("Noun-cluster candidates", report.noun_clusters)
    section("Tier 1 vocabulary (fix)", report.tier1_hits)
    section("Tier 2 vocabulary (review)", report.tier2_hits)
    section("AI tells", report.ai_tells)
    section("Terminology consistency", report.terminology_hits)
    if report.long_words:
        unique_long_words = sorted(set(w.lower() for w in report.long_words))
        print(f"-- Long words ({LONG_WORD_SYLLABLES}+ syllables, {len(unique_long_words)} unique) --")
        print("  " + ", ".join(unique_long_words[:30]))
        if len(unique_long_words) > 30:
            print(f"  ... and {len(unique_long_words) - 30} more")
        print()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", help="Markdown file to check")
    parser.add_argument(
        "--strict", action="store_true",
        help="Exit non-zero on any hard-ban hit (em dash, semicolon, ALL CAPS, "
        "Tier 1 word, curly quote) or a sentence over the length ceiling.",
    )
    args = parser.parse_args()

    with open(args.path, "r", encoding="utf-8") as f:
        text = f.read()

    report = analyze(text)
    print_report(report, args.path)

    if args.strict:
        failed = bool(report.hard_fails) or bool(report.long_sentences)
        if failed:
            print("STRICT MODE: failed.")
            return 1
        print("STRICT MODE: passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
