import { createFileRoute, redirect } from '@tanstack/react-router';

/** Image generation was retired; keep the indexed URL alive for search. */
export const Route = createFileRoute('/create_/image')({
  beforeLoad: () => {
    throw redirect({ to: '/create/video', hash: 'studio', statusCode: 301 });
  },
});
