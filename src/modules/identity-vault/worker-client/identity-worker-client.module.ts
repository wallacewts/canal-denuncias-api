import { Module } from '@nestjs/common';
import { IdentityWorkerClient } from './identity-worker.client.js';

/**
 * Cliente do identity-worker (D101), num módulo próprio: o envio (ReportsModule) e o cofre (IdentityVaultModule) usam
 * sem depender um do outro.
 */
@Module({ providers: [IdentityWorkerClient], exports: [IdentityWorkerClient] })
export class IdentityWorkerClientModule {}
