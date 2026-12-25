export {
  processHtmlDocument,
  type DocumentExtractionResult,
  type ProcessHtmlInput,
} from './documentProcessor.js';
export {
  computeContentHash,
  computeSimHash,
  hammingDistanceHex,
  isNearDuplicate,
} from './fingerprint.js';
export { normalizeUnicodeText, tokenizeText } from './textNormalizer.js';
