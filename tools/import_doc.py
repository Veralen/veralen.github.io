"""Turn the Claude Docs markup of the story into content/abyss.md.

Usage:  python tools/import_doc.py [--accept]

Reads content/abyss.doc.xml (the tab's markup, saved from a read of the doc).
Open suggestions are left out by default, so the Markdown matches the doc as it
stands. Pass --accept to write the text as it would read with every open
suggestion accepted.
"""
import html
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "content" / "abyss.doc.xml"
OUT = ROOT / "content" / "abyss.md"

# Chart widget id -> image file and alt text (the chart's own title).
FIGURES = {
    "d9b9a2ad-f683": ("fig-01-three-measures.png", "US frontier AI: three measures, three different trends"),
    "a3dd4f75-96bc": ("fig-02-rsi-scenario.png", "If AI improves itself, seven months could become years"),
    "7d05211c-3823": ("fig-03-launch-slide.png", "Eagle 3 now leads 60% of our research"),
    "2932a705-d69b": ("fig-04-xiuyuan-report.png", "Xiuyuan: AI leads 1% of our research"),
    "1c8caaad-97d2": ("fig-05-building-4-load.png", "Building 4 power load"),
    "d35bfd7e-f31b": ("fig-06-whiteboard.png", "Planning cell whiteboard"),
    "0fd9a04d-f02a": ("fig-07-forecast.png", "Scenario comparison: human sign-off on routine work"),
    "46092a1b-cab5": ("fig-08-commission-slide.png", "Catch-up time has risen twice running"),
    "0f564813-7662": ("fig-09-night-desk.png", "Both conditions met: 25% fully automated, 16 months to catch up"),
    "619e2a93-7229": ("fig-10-same-hour.png", "Cold Spring: timing by component"),
    "7d684fb1-2938": ("fig-11-operations-map.png", "Cold Spring: execution status"),
}


def runs_of(inner: str, accept: bool):
    """Yield (text, italic, bold) for each <text> run of a paragraph."""
    for m in re.finditer(r"<text\b[^>]*>(.*?)</text>", inner, flags=re.S):
        body = m.group(1)
        drop, keep = ("del", "ins") if accept else ("ins", "del")
        body = re.sub(rf"<{drop}\b[^>]*>.*?</{drop}>", "", body, flags=re.S)
        body = re.sub(rf"</?{keep}\b[^>]*>", "", body)
        italic = "<italic>" in body
        bold = "<bold>" in body
        text = html.unescape(re.sub(r"<[^>]+>", "", body))
        if text:
            yield text, italic, bold


def inline(inner: str, accept: bool) -> str:
    merged = []
    for text, italic, bold in runs_of(inner, accept):
        if merged and merged[-1][1] == italic and merged[-1][2] == bold:
            merged[-1][0] += text
        else:
            merged.append([text, italic, bold])
    out = []
    for text, italic, bold in merged:
        mark = ("**" if bold else "") + ("*" if italic else "")
        if not mark or not text.strip():
            out.append(text)
            continue
        lead = text[: len(text) - len(text.lstrip())]
        tail = text[len(text.rstrip()):]
        out.append(f"{lead}{mark}{text.strip()}{mark[::-1]}{tail}")
    return re.sub(r"[ \t]+", " ", "".join(out)).strip()


def convert(xml: str, accept: bool) -> str:
    xml = re.sub(r"<suggestions>.*?</suggestions>", "", xml, flags=re.S)
    lines = []
    pattern = r"<(paragraph|embed|list)\b([^>]*?)(/>|>(.*?)</\1>)"
    for tag, attrs, _, inner in re.findall(pattern, xml, flags=re.S):
        inner = inner or ""
        whole = re.search(r"suggest='(ins|del)'", attrs)
        if whole and ((whole.group(1) == "ins") != accept):
            continue
        if tag == "embed":
            ref = re.search(r"ref='node/([^']+)'", attrs).group(1)
            caption = html.unescape(re.search(r"caption='([^']*)'", attrs).group(1))
            name, alt = FIGURES.get(ref, (f"{ref}.png", caption))
            lines.append(f"![{alt}](figures/{name} \"{caption}\")")
        elif tag == "list":
            items = re.findall(r"<listItem\b[^>]*>(.*?)</listItem>", inner, flags=re.S)
            block = [f"- {inline(item, accept)}" for item in items]
            lines.append("\n".join(b for b in block if b != "- "))
        else:
            text = inline(inner, accept)
            if not text:
                continue
            level = re.search(r"heading='(\d)'", attrs)
            lines.append(("#" * int(level.group(1)) + " " if level else "") + text)
    return "\n\n".join(lines) + "\n"


if __name__ == "__main__":
    accept = "--accept" in sys.argv
    md = convert(SRC.read_text(encoding="utf-8"), accept)
    OUT.write_text(md, encoding="utf-8")
    words = len(re.sub(r"!\[.*?\)\n", "", md).split())
    print(f"wrote {OUT.relative_to(ROOT)}: {words} words, suggestions {'accepted' if accept else 'left out'}")
