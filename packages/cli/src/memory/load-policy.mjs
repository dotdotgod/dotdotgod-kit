import { joinDocRoot, isValidPathPattern, normalizePathPattern } from './paths.mjs';
import { roleDirectory } from './area-routes.mjs';

export const DEFAULT_LOAD_POLICY = {
  documentationSummary: {
    exclude: ['docs/plan', 'docs/archive'],
  },
};

export function cloneLoadPolicy(policy = DEFAULT_LOAD_POLICY) {
  return {
    documentationSummary: {
      exclude: [...(policy.documentationSummary?.exclude ?? DEFAULT_LOAD_POLICY.documentationSummary.exclude)],
    },
  };
}

export function defaultLoadPolicyForRoot(root) {
  return cloneLoadPolicy({ documentationSummary: { exclude: [joinDocRoot(root, 'plan'), joinDocRoot(root, 'archive')] } });
}

export function loadExclusionsForRoutes(config) {
  return ['plan', 'archive'].map(kind => roleDirectory(config, kind, false) ?? joinDocRoot(config.documentation.root, kind));
}

export function normalizeLoadPolicy(raw, fallbackExclude) {
  const normalize = (values) => (Array.isArray(values) ? [...new Set(values.map(normalizePathPattern))] : []);
  return cloneLoadPolicy({
    documentationSummary: {
      exclude: raw?.documentationSummary?.exclude === undefined
        ? fallbackExclude
        : normalize(raw.documentationSummary.exclude),
    },
  });
}

export function validateLoadPolicy(load, add, file) {
  if (load !== undefined) {
    if (!load || typeof load !== 'object' || Array.isArray(load)) {
      add('LOAD_CONFIG_INVALID', 'load', 'Expected an object.');
    } else {
      for (const key of ['pinnedPaths', 'pinnedBodies']) {
        if (Object.hasOwn(load, key)) add('LOAD_CONFIG_RETIRED_FIELD', `load.${key}`, 'This field has been removed.', `remove load.${key} from ${file}.`);
      }
      if (load.documentationSummary !== undefined) {
        const summary = load.documentationSummary;
        if (!summary || typeof summary !== 'object' || Array.isArray(summary)) {
          add('LOAD_CONFIG_INVALID_DOCUMENTATION_SUMMARY', 'load.documentationSummary', 'Expected an object.');
        } else if (summary.exclude !== undefined) {
          if (!Array.isArray(summary.exclude)) add('LOAD_CONFIG_INVALID_DOCUMENTATION_SUMMARY_EXCLUDE', 'load.documentationSummary.exclude', 'Expected an array of path strings.');
          else if (summary.exclude.some((value) => !isValidPathPattern(value) || (typeof value === 'string' && value.trim().startsWith('/')))) add('LOAD_CONFIG_INVALID_DOCUMENTATION_SUMMARY_EXCLUDE', 'load.documentationSummary.exclude', 'Expected repository-relative path strings using exact paths, /** subtree patterns, or **/suffix patterns.');
        }
      }
    }
  }
}
