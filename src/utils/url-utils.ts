export function getJobId(link: string) {
  try {
    const parsedUrl = new URL(link);

    if (!parsedUrl.hostname.endsWith('linkedin.com')) {
      return null;
    }

    const currentJobId = parsedUrl.searchParams.get('currentJobId');
    if (currentJobId !== null) return currentJobId;

    const pathSegments = parsedUrl.pathname.split('/');
    const viewIndex = pathSegments.indexOf('view');

    if (viewIndex !== -1 && pathSegments[viewIndex + 1].length > 0) {
      return pathSegments[viewIndex + 1];
    }

    return null;
  } catch {
    return null;
  }
}
