/**
 * @fileoverview Document structure extraction.
 * @module modules/structure
 */
class DocumentStructure {
  constructor() {
    this.blocks = [];
    this.paragraphs = [];
    this.headings = [];
    this.readingOrder = [];
  }

  addBlock(text, bbox, type = "text") {
    this.blocks.push({ text, bbox, type });
    this.readingOrder.push(this.blocks.length - 1);
  }

  addHeading(text, level, bbox) {
    this.headings.push({ text, level, bbox });
  }

  addParagraph(text, bbox) {
    this.addBlock(text, bbox, "paragraph");
  }
}

module.exports = { DocumentStructure };
