/**
 * Workflow Intelligence — Public API
 * Phase 65: Campaign Intelligence Engine
 */

export type { PromptPattern, PatternAnalysis } from './pattern-extractor';
export { extractPatterns, promptTemplateHash } from './pattern-extractor';

export type { PromptOptimisationResult } from './prompt-optimizer';
export { optimizePrompt } from './prompt-optimizer';
