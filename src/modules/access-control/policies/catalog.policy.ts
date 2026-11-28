import { Policy } from '@nestjs/authorization';
import type { StaffUser } from '../../../infra/auth/staff-user.js';
import { hasAbility } from '../abilities.js';

/** Categorias de denúncia (ACL-01, CAT-02, CAT-05): gestão só pelo ADMIN; leitura para os filtros da caixa. */
@Policy()
export class CatalogPolicy {
  manageCategories(user: StaffUser | null): boolean {
    return hasAbility(user, 'categories.manage');
  }

  /** Lista de leitura para filtrar a caixa (CAT-05, D92): quem lista denúncias, sem habilidade nova. */
  listForReports(user: StaffUser | null): boolean {
    return hasAbility(user, 'reports.list');
  }
}
