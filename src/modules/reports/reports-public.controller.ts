import { Body, HttpCode, Post } from '@nestjs/common';
import { ApiCreatedResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { PublicApi } from '../../common/http/route-decorators.js';
import { ReportSubmissionService } from './report-submission.service.js';
import { reportSubmissionSchema, type ReportSubmissionInput } from './report-submission.schema.js';
import { reportReceiptSchema, type ReportReceipt } from './reports.responses.js';

/**
 * Envio anônimo da denúncia (REP-02, contracts/denuncias-api.md). Sem parâmetro de caminho nem query, sem cookie e
 * sem identidade; nada de IP, user-agent ou corpo em log. A chave aparece só nesta resposta.
 */
@PublicApi('reports')
export class ReportsPublicController {
  constructor(private readonly submissions: ReportSubmissionService) {}

  @Post()
  @HttpCode(201)
  @ApiCreatedResponse({
    description:
      'Denúncia recebida. `accessKey` aparece só aqui (o servidor guarda apenas o hash); `receivedOn` é a data do ' +
      'recebimento em America/Sao_Paulo.',
    schema: toOpenApiSchema(reportReceiptSchema),
  })
  @ApiErrors({
    400: 'corpo inválido (inclusive categoria inexistente ou inativa e qualquer campo de identificação)',
    409: ['PROTOCOL_UNAVAILABLE'],
  })
  submit(@Body({ schema: reportSubmissionSchema }) body: ReportSubmissionInput): Promise<ReportReceipt> {
    return this.submissions.submit(body);
  }
}
