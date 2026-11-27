/**
 * Fortlaufender FNV-1a-Hash (32 Bit) über das Ereignisprotokoll.
 * Dient dem Reproduzierbarkeitsnachweis: gleicher Seed und gleiches Szenario ⇒ gleicher Hash.
 */
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

export class EventLogHash {
  private state = FNV_OFFSET;

  /** Nimmt einen Protokolleintrag auf. Zahlen werden über `String(x)` (kürzeste exakte Darstellung) kodiert. */
  add(time: number, type: string, entityId: string): void {
    this.addString(`${String(time)}|${type}|${entityId};`);
  }

  addString(text: string): void {
    let h = this.state;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, FNV_PRIME);
    }
    this.state = h >>> 0;
  }

  /** Hash als achtstellige Hexadezimalzahl. */
  digest(): string {
    return this.state.toString(16).padStart(8, '0');
  }
}
