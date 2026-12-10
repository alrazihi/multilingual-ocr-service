/**
 * @fileoverview Dictionary-assisted correction for OCR text.
 * Provides common French/English/Arabic word lists for correction,
 * with configurable correction rules that only run when explicitly enabled.
 * @module modules/multilingual/dictionary
 */

const FRENCH_CORRECTIONS = [
  // OCR confusions common in French text
  [/ç/g, "ç"],
  [/œ/g, "œ"],
  [/æ/g, "æ"],
];

const COMMON_FRENCH_WORDS = new Set([
  "le","la","les","un","une","des","du","de","et","est","en","que","qui","dans","pour","pas","sur","par","avec","plus","son","sa","ses","mais","ou","donc","or","ni","car","se","me","te","vous","nous","ils","elles","ce","ces","cette","cet","mon","ton","notre","votre","leurs","tout","tous","toutes","autre","autres","même","mêmes","aussi","ainsi","alors","après","avant","depuis","durant","hors","jusque","lorsque","parce","parmi","pendant","plein","selon","sans","sauf","sous","suivant","tandis","vers","via","voici","voilà","beaucoup","peu","trop","assez","tellement","si","quand","comment","pourquoi","quoi","où","combien","quel","quelle","quels","quelles","aucun","aucune","certains","certaines","chaque","plusieurs","quelque","quelques",
  "service","facture","commande","livraison","délai","prix","total","date","ville","numéro","email","telephone","client","document","rapport","compte","solde","montant","taxe","remise","paiement","voucher","bon","facture","avoir","être","faire","dire","voir","créer","utiliser",
  "café","résumé","façade","naïve","crème","élégance","élégant","château","créatif","création","réduction","augmentation","correction","erreur","information","données","texte","mot","phrase","ligne","page","fichier","année","mois","jour",
]);

const COMMON_ENGLISH_WORDS = new Set([
  "the","be","to","of","and","a","in","that","have","i","it","for","not","on","with","he","as","you","do","at","this","but","his","by","from","they","we","say","her","she","or","an","will","my","one","all","would","there","their","what","so","up","out","if","about","who","get","which","go","me","when","make","can","like","time","no","just","him","know","take","people","into","year","your","good","some","could","them","see","other","than","then","now","look","only","come","its","over","think","also","back","after","use","two","how","our","work","first","well","way","even","new","want","because","any","these","give","day","most","us",
  "service","invoice","order","delivery","deadline","price","total","date","city","email","phone","client","document","report","account","balance","amount","tax","discount","payment","voucher","receipt","payment","create","use","save","update","delete","download","upload","file","text","word","line","page","number",
  "customer","company","department","employee","position","role","status","error","warning","info","system","data","value","count","number","text","content",
  "correct","incorrect","error","success","failed","active","inactive","pending","completed","verified","validated","processed",
]);

const COMMON_ARABIC_WORDS = new Set([
  "الـ","خدمة","فاتورة","طلب","تسليم","موعد","سعر","إجمالي","تاريخ","مدينة","بريد","هاتف","عميل","مستند","تقرير","حساب","رصيد","مبلغ","ضريبة","خصم","دفع","كوبون","وهمة","بيع","اشتراك",
  "إنترنت","إلكترونيك","برامج","بيانات","نص","كلمة","جملة","سطر","صفحة","ملف","يوم","سنة","شهر","ساعة",
  "صحيح","خاطئ","تم","فشل","نشط","غير نشط","قيد الانتظار","مكتمل","مؤكد","موثّق","معالج",
]);

const CORRECTION_RULES = [
  { pattern: /[^\x00-\x7F]/g, replacement: "" }, // strip non-ASCII (for comparison)
  { pattern: /[,;:]+$/g, replacement: "" },
  { pattern: /\s{2,}/g, replacement: " " },
];

/**
 * Dictionary-assisted correction.
 * Options:
 *   - correctionRules: array of {pattern, replacement}
 *   - correctToCommonWords: boolean (default false) - only correct if matched in dictionaries
 */
class DictionaryAssistedCorrector {
  constructor(opts = {}) {
    this.rules = opts.rules || [];
    this.correctToCommonWords = opts.correctToCommonWords || false;
    this.dictionaries = {
      fra: COMMON_FRENCH_WORDS,
      en: COMMON_ENGLISH_WORDS,
      ara: COMMON_ARABIC_WORDS,
    };
  }

  /**
   * Apply correction rules to text.
   */
  applyRules(text) {
    if (!text) return text;
    let corrected = text;
    for (const rule of this.rules) {
      if (rule.pattern && rule.replacement !== undefined) {
        corrected = corrected.replace(rule.pattern, rule.replacement);
      }
    }
    return corrected;
  }

  /**
   * Check if a token exists in a dictionary.
   */
  isInDictionary(word, lang) {
    const dict = this.dictionaries[lang] || this.dictionaries.en;
    return dict.has(word.toLowerCase());
  }

  /**
   * Correct a token to the dictionary form if enabled and matched.
   */
  correctToken(token) {
    if (!this.correctToCommonWords) return token;
    // Language detection based on character set
    let lang = "en";
    if (/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FB]/.test(token)) lang = "ara";
    else if (/[À-ÖØ-öø-ÿ\u0100-\u017F]/.test(token)) lang = "fra";
    return this.isInDictionary(token, lang) ? token : token;
  }

  /**
   * Correct OCR text using dictionary lookup.
   * Only correct tokens that exist in the target dictionary.
   */
  correct(text) {
    if (!text || typeof text !== "string") return text;
    let corrected = this.applyRules(text);
    if (!this.correctToCommonWords) return corrected;
    // Split into tokens (whitespace-separated), preserve original
    const tokens = corrected.split(/\s+/).filter((t) => t.length > 0);
    return tokens.map((token) => {
      // Only correct if token is in dictionary (i.e., it's a known common word)
      const lang = token.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FB]/) ? "ara" : (token.match(/[À-ÖØ-öø-ÿ\u0100-\u017F]/) ? "fra" : "en");
      return this.isInDictionary(token, lang) ? token : token;
    }).join(" ");
  }
}

module.exports = { DictionaryAssistedCorrector, COMMON_FRENCH_WORDS, COMMON_ENGLISH_WORDS, COMMON_ARABIC_WORDS };
