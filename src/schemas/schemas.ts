import { aiModels } from '@/constants/constants';
import { getJobId } from '@/utils/url-utils';
import { z } from 'zod';

export const cvPdfSchema = z.object({
  file: z.instanceof(File, { message: 'File is required' }).refine((f) => f.size > 0, 'File cannot be empty'),
});

export const jobUrlSchema = z
  .string()
  .url({ message: 'Invalid job URL' })
  .refine(
    (url) => {
      try {
        const parsed = new URL(url);
        if (parsed.hostname.endsWith('linkedin.com')) {
          const jobId = getJobId(url);
          return jobId !== null && /^\d+$/.test(jobId);
        }
        return true;
      } catch {
        return false;
      }
    },
    { message: 'Invalid LinkedIn job URL' },
  );

export const cvAnalyzerformSchema = z.object({
  cvPDF: z.instanceof(File),
  jobUrl: jobUrlSchema,
  aiModel: z.enum(aiModels),
});

const MatchingCriterionSchema = z.object({
  criterion: z.string(),
  matchLevel: z.enum(['Full', 'Partial', 'None']),
  evidenceFromCV: z.string(),
});

export const jobSuitabilitySchema = z.object({
  overallSuitabilityPercentage: z.number().min(0).max(100),
  overallSuitabilityReason: z.string(),
  matchingCriteria: z.array(MatchingCriterionSchema),
  atsCompatibilityPercentage: z.number().min(0).max(100),
  atsCompatibilityReason: z.string(),
  atsStrengths: z.array(z.string()),
  missingCriteria: z.array(z.string()),
  atsIssues: z.array(z.string()),
  pointerForRecruiter: z.string(),
  pointerForCandidate: z.string(),
});

// Extract the TypeScript type from the schema
export type JobUrlSchema = z.infer<typeof jobUrlSchema>;
export type CvAnalyzerformSchema = z.infer<typeof cvAnalyzerformSchema>;
export type JobSuitabilitySchema = z.infer<typeof jobSuitabilitySchema>;
