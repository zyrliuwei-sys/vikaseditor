import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/operations/journey')({
  server: {
    handlers: {
      GET: (context) => runAdminRoute('operations_journey', context),
    },
  },
});
