import { Policy } from '@nestjs/authorization';
import type { StaffUser } from '../../../infra/auth/staff-user.js';
import { hasAbility } from '../abilities.js';

/** Parâmetros do sistema (ACL-01, CAT-03): SLA e prazos pelo ADMIN; prazo de retenção pelo DPO. */
@Policy()
export class SettingsPolicy {
  sla(user: StaffUser | null): boolean {
    return hasAbility(user, 'settings.sla');
  }

  retention(user: StaffUser | null): boolean {
    return hasAbility(user, 'retention.manage');
  }

  /** Ver os parâmetros (CAT-03): ADMIN ou DPO; cada um edita só as chaves da própria habilidade (D66). */
  view(user: StaffUser | null): boolean {
    return hasAbility(user, 'settings.sla') || hasAbility(user, 'retention.manage');
  }
}
