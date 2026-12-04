function appendEmphasis(element: HTMLElement, text: string) {
  let offset = 0;
  for (const match of text.matchAll(/\*\*([^*]+?)\*\*/g)) {
    const strong = element.ownerDocument.createElement("strong");
    strong.textContent = match[1];
    element.append(text.slice(offset, match.index), strong);
    offset = match.index + match[0].length;
  }
  element.append(text.slice(offset));
}

export function renderConsultationAnswer(container: HTMLElement, answer: string) {
  const doc = container.ownerDocument;
  const blocks = doc.createDocumentFragment();
  let list: HTMLUListElement | undefined;
  let block: HTMLElement | undefined;
  let lines: string[] = [];

  function finishBlock() {
    if (block) appendEmphasis(block, lines.join("\n"));
    block = undefined;
    lines = [];
  }

  for (const line of answer.split(/\r\n?|\n/)) {
    if (!line.trim()) {
      finishBlock();
      list = undefined;
      continue;
    }
    const bullet = /^\s*[-*][ \t]+(.+)$/.exec(line);
    if (bullet) {
      finishBlock();
      if (!list) {
        list = doc.createElement("ul");
        blocks.append(list);
      }
      block = doc.createElement("li");
      list.append(block);
      lines.push(bullet[1]);
    } else if (list && /^\s+/.test(line)) {
      lines.push(line.trimStart());
    } else {
      if (list) finishBlock();
      list = undefined;
      if (!block) {
        block = doc.createElement("p");
        blocks.append(block);
      }
      lines.push(line);
    }
  }
  finishBlock();
  container.replaceChildren(blocks);
}
