import { Module } from '@nestjs/common';
import { createWorkbenchStore, WORKBENCH_STORE } from './store.js';

/** The single writable store shared by all workbench features and ontologies. */
@Module({
  providers: [{ provide: WORKBENCH_STORE, useFactory: () => createWorkbenchStore() }],
  exports: [WORKBENCH_STORE]
})
export class WorkbenchStateModule {}
