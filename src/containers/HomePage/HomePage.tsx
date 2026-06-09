import { jobSuitabilitySchema } from '@/schemas/schemas';
import { experimental_useObject as useObject } from '@ai-sdk/react';
import { Button, Container, Grid, Group, Paper, Text, Transition } from '@mantine/core';
import { IconDownload, IconFileDescription } from '@tabler/icons-react';
import { useState } from 'react';
import { CvUploadForm } from './CvUploadForm';
import { SuitabilityResult } from './SuitabilityResult';

function downloadFile(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const HomePage = () => {
  const [jobDescription, setJobDescription] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [jobLocation, setJobLocation] = useState('');

  const customFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fetch(input, init);
    const desc = response.headers.get('X-Job-Description');
    if (desc !== null) {
      setJobDescription(decodeURIComponent(atob(desc)));
    }
    const title = response.headers.get('X-Job-Title');
    if (title !== null) {
      setJobTitle(decodeURIComponent(atob(title)));
    }
    const location = response.headers.get('X-Job-Location');
    if (location !== null) {
      setJobLocation(decodeURIComponent(atob(location)));
    }
    return response;
  }) as typeof fetch;

  const {
    error,
    isLoading,
    object: resultData,
    submit: submitToApi,
  } = useObject({ api: '/api/ats-scorer', schema: jobSuitabilitySchema, fetch: customFetch });
  const showResults = resultData !== undefined && Object.keys(resultData).length > 0;

  const parsedError =
    error !== undefined
      ? (() => {
          try {
            return JSON.parse(error.message) as { error: string; logId: string };
          } catch {
            return undefined;
          }
        })()
      : undefined;

  if (error) {
    return (
      <Container size='xl' py='xl'>
        <Grid justify='center'>
          <Grid.Col span={6}>
            <CvUploadForm onSubmit={submitToApi} isLoading={isLoading} />
            <Group justify='center' mt='md'>
              {parsedError !== undefined ? (
                <>
                  <Text c='red' size='sm' ta='center'>
                    {parsedError.error}
                  </Text>
                  <Text c='dimmed' size='xs' ta='center'>
                    Reference: {parsedError.logId}
                  </Text>
                </>
              ) : (
                <Text c='red' size='sm' ta='center'>
                  {error.message}
                </Text>
              )}
            </Group>
          </Grid.Col>
        </Grid>
      </Container>
    );
  }

  const submit = (props: { jobUrl: string; jobDescription?: string; aiModel: string }) => {
    submitToApi({
      jobUrl: props.jobUrl,
      ...(props.jobDescription !== '' && { jobDescription: props.jobDescription }),
      aiModel: props.aiModel,
    });
  };

  return (
    <Container size='xl' py='xl'>
      <Grid gutter='xl'>
        {/* Left Column: Form */}
        {/* Moves to side (span 4) when streaming starts, otherwise centered (span 6) */}
        <Grid.Col span={{ base: 12, md: showResults ? 4 : 6 }} offset={{ md: showResults ? 0 : 3 }}>
          <CvUploadForm onSubmit={submit} isLoading={isLoading} />
          {showResults && (
            <Paper shadow='xs' radius='md' p='md' withBorder mt='md'>
              <Group gap='sm'>
                <Button
                  size='xs'
                  variant='light'
                  color='green'
                  leftSection={<IconDownload size={14} />}
                  onClick={() =>
                    downloadFile(JSON.stringify(resultData, null, 2), 'ats_score.json', 'application/json')
                  }
                >
                  ATS Report
                </Button>
                {jobDescription !== '' && (
                  <Button
                    size='xs'
                    variant='light'
                    color='green'
                    leftSection={<IconFileDescription size={14} />}
                    onClick={() => downloadFile(jobDescription, 'job_description.md', 'text/markdown')}
                  >
                    Job Description
                  </Button>
                )}
              </Group>
            </Paper>
          )}
        </Grid.Col>

        {showResults && (
          <Grid.Col span={{ base: 12, md: 8 }}>
            <Transition mounted={showResults} transition='slide-left' duration={400} timingFunction='ease'>
              {(styles) => (
                <div style={styles}>
                  {/* @ts-expect-error */}
                  <SuitabilityResult data={resultData} jobTitle={jobTitle} jobLocation={jobLocation} />
                </div>
              )}
            </Transition>
          </Grid.Col>
        )}
      </Grid>
    </Container>
  );
};
