import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { db } from '@/api/db';
import type { AiModel } from '@/constants/constants';
import { aiModels } from '@/constants/constants';
import { aiResponse } from '@/utils/server-only-utils';
import { fetchJobDescriptionFromUrl } from '@/utils/utils';

export const Route = createFileRoute('/api/ats-scorer')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const {
            jobUrl,
            jobDescription,
            aiModel,
          }: { jobUrl: string; jobDescription?: string; aiModel: AiModel } = await request.json();
          z.enum(aiModels).parse(aiModel);

          const hasUrl = jobUrl !== '';
          const hasJobDescription = jobDescription !== undefined && jobDescription !== '';
          if (hasUrl === hasJobDescription) {
            return new Response('Provide either a Job URL or Job Description, not both', { status: 400 });
          }

          let jobContent: string;
          let jobTitle: string | undefined;
          let jobLocation: string | undefined;
          if (hasUrl) {
            if (db.cvMarkDown.length === 0) {
              return new Response('Please reupload the pdf and try again', { status: 500 });
            }
            const result = await fetchJobDescriptionFromUrl(jobUrl);
            if (result.content === null) {
              return new Response(
                JSON.stringify({
                  error:
                    'Could not parse job description from the URL. Please paste the job description manually.',
                  logId: result.logId,
                }),
                { status: 400, headers: { 'Content-Type': 'application/json', 'X-Log-Id': result.logId } },
              );
            }
            jobContent = result.content;
            jobTitle = result.title;
            jobLocation = result.location;
          } else {
            const raw = jobDescription!.trim();
            if (raw === '') {
              return new Response('Job description is required', { status: 400 });
            }
            jobContent = raw.replace(/<[^>]*>/g, '').replace(/[<>"'&]/g, '');
          }
          const resp = aiResponse(aiModel, jobContent, db.cvMarkDown);
          const headers = new Headers(resp.headers);
          headers.set('X-Job-Description', btoa(encodeURIComponent(jobContent)));
          if (jobTitle !== undefined) {
            headers.set('X-Job-Title', btoa(encodeURIComponent(jobTitle)));
          }
          if (jobLocation !== undefined) {
            headers.set('X-Job-Location', btoa(encodeURIComponent(jobLocation)));
          }
          return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers });
        } catch (error) {
          console.log(error);
          return new Response('Oh no', { status: 500 });
        }
      },
    },
  },
});
