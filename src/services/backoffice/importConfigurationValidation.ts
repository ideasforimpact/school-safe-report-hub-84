import { z } from 'zod';
import { CONTRIBUTING_FACTOR_NAME_MAX_LENGTH, REPORT_TYPE_NAME_MAX_LENGTH } from '@/components/constants';

const nameOnlySchema = (maxLength: number) =>
  z.object({
    name: z
      .string()
      .trim()
      .min(1, 'Name is required')
      .max(maxLength, `Name must be at most ${maxLength} characters`),
  }).passthrough();

const contributingFactorTemplateSchema = nameOnlySchema(CONTRIBUTING_FACTOR_NAME_MAX_LENGTH);
const reportTypeTemplateSchema = nameOnlySchema(REPORT_TYPE_NAME_MAX_LENGTH);

export interface ImportTemplatesByType {
  [typeKey: string]: {
    contributing_factors: unknown[];
    report_types: unknown[];
  };
}

function validateSection(
  templatesByType: ImportTemplatesByType,
  sectionKey: 'contributing_factors' | 'report_types',
  schema: z.ZodTypeAny,
  sectionLabel: string
): string[] {
  const errors: string[] = [];
  for (const [typeKey, templates] of Object.entries(templatesByType)) {
    for (const item of templates[sectionKey]) {
      const result = schema.safeParse(item);
      if (!result.success) {
        const name = (item as { name?: unknown })?.name;
        const label = typeof name === 'string' && name ? `"${name}"` : '(unnamed)';
        const messages = result.error.issues.map((issue) => issue.message).join(', ');
        errors.push(`[${typeKey}] ${sectionLabel} ${label}: ${messages}`);
      }
    }
  }
  return errors;
}
export function validateContributingFactorTemplates(templatesByType: ImportTemplatesByType): string[] {
  return validateSection(templatesByType, 'contributing_factors', contributingFactorTemplateSchema, 'Contributing Factor');
}

export function validateReportTypeTemplates(templatesByType: ImportTemplatesByType): string[] {
  return validateSection(templatesByType, 'report_types', reportTypeTemplateSchema, 'Report Type');
}
