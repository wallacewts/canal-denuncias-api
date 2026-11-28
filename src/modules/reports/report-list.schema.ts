import { z } from 'zod';
import { Priority } from '../../common/enums/priority.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';
import { decodeDueCursor } from '../../common/pagination/cursor-due.js';
import { pageQueryShape } from '../../common/pagination/page.schema.js';
import { strictObject, uuid } from '../../common/validation/schemas.js';

/**
 * Query da caixa de denúncias (REP-03, contracts/denuncias-api.md). Paginação própria (D71): `limit` igual ao do
 * `pageQueryShape` e `after` com o cursor composto de prazo e id. Mensagens fixas, sem o valor recebido.
 */
export const reportListQuerySchema = strictObject({
  limit: pageQueryShape.limit,
  after: z
    .string()
    .optional()
    .transform((value, ctx) => {
      if (value === undefined) return undefined;
      const cursor = decodeDueCursor(value);
      if (!cursor) {
        ctx.addIssue({ code: 'custom', message: 'Cursor inválido' });
        return z.NEVER;
      }
      return cursor;
    }),
  status: z.enum(ReportStatus).optional(),
  categoryId: uuid().optional(),
  priority: z.enum(Priority).optional(),
  assignedTo: z.union([z.literal('me'), uuid()]).optional(),
  overdue: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
export type ReportListQuery = z.infer<typeof reportListQuerySchema>;
