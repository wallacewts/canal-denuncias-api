import { Body, Get, HttpStatus, NotFoundException, Param, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { AuthorizationService, Can } from '@nestjs/authorization';
import { ApiOkResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { DomainError } from '../../common/http/domain-error.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { AdminApi } from '../../common/http/route-decorators.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { SettingsPolicy } from '../access-control/policies/settings.policy.js';
import { settingListResponseSchema, settingResponseSchema, type SettingView } from './catalog.responses.js';
import { settingKeyParam, updateSettingSchema } from './catalog.schemas.js';
import { SETTINGS_CATALOG, isSettingKey, settingValueSchema } from './settings-catalog.js';
import { SettingsService, type StoredSetting } from './settings.service.js';

const SESSION = 'sessão ausente, expirada ou ainda sem o segundo fator';

/**
 * Parâmetros do sistema (CAT-03, contracts/catalog-api.md, D65, D66). Ver: ADMIN ou DPO (`SettingsPolicy.view`).
 * Alterar: a rota exige `view`; no serviço, chave fora do catálogo é 404, depois a habilidade da chave (`sla` ou
 * `retention`) decide o 403, e só então o valor é conferido contra os limites (400 sem eco).
 */
@AdminApi('settings')
@Can(SettingsPolicy, 'view')
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly authorization: AuthorizationService,
    private readonly policy: SettingsPolicy,
  ) {}

  @ApiOkResponse({
    description: 'Todos os parâmetros, com unidade, limites e se quem pede pode editar.',
    schema: toOpenApiSchema(settingListResponseSchema),
  })
  @ApiErrors({ 401: SESSION, 403: 'sem settings.sla nem retention.manage, ou troca de senha pendente' })
  @Get()
  async list(@CurrentUser() user: StaffUser): Promise<SettingView[]> {
    return (await this.settings.list()).map((s) => this.view(s, user));
  }

  @ApiOkResponse({ description: 'O parâmetro depois da alteração.', schema: toOpenApiSchema(settingResponseSchema) })
  @ApiErrors({
    400:
      'códigos: SETTING_VALUE_OUT_OF_RANGE (inteiro fora dos limites da chave; `details` com `min` e `max`); sem código: ' +
      'corpo inválido (valor não inteiro ou campo a mais)',
    401: SESSION,
    403: 'sem a habilidade da chave (settings.sla ou retention.manage)',
    404: 'chave fora do catálogo de parâmetros',
  })
  @Put(':key')
  async update(
    @CurrentUser() user: StaffUser,
    @Param('key', { schema: settingKeyParam }) key: string,
    @Body({ schema: updateSettingSchema }) body: { value: number },
  ): Promise<SettingView> {
    if (!isSettingKey(key)) throw new NotFoundException('Parâmetro não encontrado.');
    await this.authorization.authorize(SettingsPolicy, SETTINGS_CATALOG[key].edit, user);
    const parsed = settingValueSchema(key).safeParse(body.value);
    if (!parsed.success) {
      const { min, max } = SETTINGS_CATALOG[key];
      throw new DomainError(
        HttpStatus.BAD_REQUEST,
        'SETTING_VALUE_OUT_OF_RANGE',
        'Valor fora dos limites do parâmetro.',
        {
          min,
          max,
        },
      );
    }
    return this.view(await this.settings.update(key, parsed.data, user.id), user);
  }

  private view(setting: StoredSetting, user: StaffUser): SettingView {
    const { unit, min, max, edit } = SETTINGS_CATALOG[setting.key];
    return {
      key: setting.key,
      value: setting.value,
      unit,
      min,
      max,
      editable: this.policy[edit](user),
      updatedAt: setting.updatedAt.toISOString(),
    };
  }
}
