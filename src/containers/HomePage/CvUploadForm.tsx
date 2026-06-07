import { aiModels } from '@/constants/constants';
import { cvPdfSchema, jobUrlSchema } from '@/schemas/schemas';
import { isDev } from '@/utils/env-utils';
import {
  Button,
  FileInput,
  Group,
  Modal,
  Paper,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { IconExternalLink, IconFileCv, IconSparkles } from '@tabler/icons-react';
import { useForm } from '@tanstack/react-form';
import { useState } from 'react';
import { onPdfRemove, onPdfUpload } from './utils';

interface CvUploadFormProps {
  onSubmit: (props: { jobUrl: string; jobDescription?: string; aiModel: string }) => void;
  isLoading: boolean;
}

const availableAImodels = isDev ? aiModels : (['nvidia/nemotron-3-nano-30b-a3b:free'] as const);
const defaultAiModel = isDev ? aiModels[0] : 'nvidia/nemotron-3-nano-30b-a3b:free';

export const CvUploadForm: React.FC<CvUploadFormProps> = ({ onSubmit, isLoading }) => {
  const [isFileUploaded, setIsFileUploaded] = useState(false);
  const [jobInputMode, setJobInputMode] = useState<'url' | 'description'>('url');
  const [urlError, setUrlError] = useState('');
  const [descError, setDescError] = useState('');
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [pendingMode, setPendingMode] = useState<'url' | 'description' | null>(null);

  const form = useForm({
    defaultValues: {
      cvPDF: undefined as unknown as undefined | File,
      jobUrl: '',
      jobDescription: '',
      aiModel: defaultAiModel,
    },
    onSubmit: ({ value }) => {
      const { jobUrl, jobDescription, aiModel } = value;
      if (jobInputMode === 'url') {
        if (jobUrl === '') {
          setUrlError('Job URL is required');
          return;
        }
        try {
          jobUrlSchema.parse(jobUrl);
        } catch {
          setUrlError('Invalid job URL');
          return;
        }
        setUrlError('');
        setDescError('');
        void onSubmit({ aiModel, jobUrl });
      } else {
        if (jobDescription === '' || jobDescription.trim() === '') {
          setDescError('Job description is required');
          return;
        }
        setUrlError('');
        setDescError('');
        void onSubmit({ aiModel, jobUrl: '', jobDescription });
      }
    },
  });

  return (
    <Paper shadow='sm' radius='md' p='xl' withBorder>
      <Stack gap='lg'>
        <div>
          <Title order={3}>Rate my resume!</Title>
          <Text c='dimmed' size='sm'>
            Upload your CV and the Job URL to get started.
          </Text>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void form.handleSubmit();
          }}
        >
          <Stack gap='md'>
            {isDev && (
              <form.Field
                name='aiModel'
                children={(field) => (
                  <Select
                    label='Select LLM'
                    placeholder='Pick a model'
                    data={availableAImodels}
                    value={field.state.value}
                    disabled={isLoading}
                    onChange={(val) => val !== null && field.handleChange(val)}
                    onBlur={field.handleBlur}
                    comboboxProps={{ transitionProps: { transition: 'fade', duration: 100 } }}
                    allowDeselect={false}
                  />
                )}
              />
            )}
            <div>
              <Text size='sm' fw={500} mb={4}>
                Job Source
              </Text>
              <SegmentedControl
                value={jobInputMode}
                onChange={(val) => {
                  const newMode = val as 'url' | 'description';
                  const hasJobUrl = form.getFieldValue('jobUrl').trim() !== '';
                  const hasJobDescription = form.getFieldValue('jobDescription').trim() !== '';

                  const willLoseContent =
                    (jobInputMode === 'url' && newMode === 'description' && hasJobUrl) ||
                    (jobInputMode === 'description' && newMode === 'url' && hasJobDescription);

                  if (willLoseContent) {
                    setPendingMode(newMode);
                    setConfirmModalOpen(true);
                  } else {
                    setJobInputMode(newMode);
                    setUrlError('');
                    setDescError('');
                    if (newMode === 'url') form.setFieldValue('jobUrl', '');
                    else form.setFieldValue('jobDescription', '');
                  }
                }}
                data={[
                  { label: 'Job URL', value: 'url' },
                  { label: 'Job Description', value: 'description' },
                ]}
                fullWidth
                disabled={isLoading}
              />
            </div>
            {jobInputMode === 'url' ? (
              <form.Field
                name='jobUrl'
                children={(field) => (
                  <TextInput
                    label='Job URL'
                    placeholder='https://...'
                    leftSection={<IconExternalLink size={16} />}
                    value={field.state.value}
                    onChange={(e) => {
                      field.handleChange(e.target.value);
                      setUrlError('');
                    }}
                    disabled={isLoading}
                    onBlur={field.handleBlur}
                    error={urlError}
                  />
                )}
              />
            ) : (
              <form.Field
                name='jobDescription'
                children={(field) => (
                  <Textarea
                    label='Job Description'
                    placeholder='Paste the job description here...'
                    rows={6}
                    value={field.state.value}
                    onChange={(e) => {
                      field.handleChange(e.target.value);
                      setDescError('');
                    }}
                    disabled={isLoading}
                    onBlur={field.handleBlur}
                    error={descError}
                  />
                )}
              />
            )}

            {/* File Upload Field */}
            <form.Field
              name='cvPDF'
              validators={{ onChange: cvPdfSchema.shape.file }}
              children={(field) => (
                <FileInput
                  label='Upload CV (PDF)'
                  placeholder='Select your CV'
                  leftSection={<IconFileCv size={16} />}
                  accept='application/pdf'
                  onChange={(file) => {
                    if (!file) {
                      setIsFileUploaded(false);
                      void onPdfRemove();
                      return;
                    }
                    setIsFileUploaded(true);
                    field.handleChange(file);
                    const formData = new FormData();
                    formData.append('cvPDF', file);
                    void onPdfUpload({ data: formData });
                  }}
                  disabled={isLoading}
                  onBlur={field.handleBlur}
                  error={
                    !field.state.meta.isValid && field.state.meta.errors.map((m) => m?.message).join(', ')
                  }
                  clearable={!isLoading}
                />
              )}
            />
            <form.Subscribe
              selector={(state) => [state.canSubmit, state.isSubmitting, state.values]}
              children={([canSubmit, isSubmitting, values]) => {
                const canSubmit_ = canSubmit === true;
                const isSubmitting_ = isSubmitting === true;
                const v = values as { jobUrl: string; jobDescription: string };
                const hasInput = jobInputMode === 'url' ? v.jobUrl !== '' : v.jobDescription !== '';
                return (
                  <Group justify='flex-end' mt='md'>
                    <Button
                      type='submit'
                      variant='gradient'
                      gradient={{ from: 'red', to: 'blue', deg: 90 }}
                      disabled={!canSubmit_ || isSubmitting_ || isLoading || !isFileUploaded || !hasInput}
                      mt={16}
                      w={'100%'}
                      rightSection={<IconSparkles size={18} stroke={1.5} />}
                    >
                      {isSubmitting_ || isLoading ? 'Analyzing...' : 'Assess my resume'}
                    </Button>
                  </Group>
                );
              }}
            />
          </Stack>
        </form>
      </Stack>

      <Modal
        opened={confirmModalOpen}
        onClose={() => setConfirmModalOpen(false)}
        title='Switch Job Source?'
        centered
        withCloseButton={false}
      >
        <Text mb='lg'>
          {pendingMode === 'description'
            ? 'Your Job URL will be cleared if you switch to Job Description.'
            : 'Your Job Description will be cleared if you switch to Job URL.'}
        </Text>
        <Group justify='flex-end'>
          <Button variant='default' onClick={() => setConfirmModalOpen(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              if (pendingMode !== null) {
                setJobInputMode(pendingMode);
                setUrlError('');
                setDescError('');
                if (pendingMode === 'url') form.setFieldValue('jobUrl', '');
                else form.setFieldValue('jobDescription', '');
              }
              setConfirmModalOpen(false);
              setPendingMode(null);
            }}
          >
            Confirm
          </Button>
        </Group>
      </Modal>
    </Paper>
  );
};
