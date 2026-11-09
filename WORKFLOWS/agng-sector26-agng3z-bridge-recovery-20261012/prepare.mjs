// Successor paths only. Importing this module never prepares or launches a run.
import path from 'node:path';
import {REPO,RUN} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
export const ROOT=import.meta.dirname;
export const OUT=path.join(REPO,'.context/capp0/s26-bridge-recovery-20261012');
export const RUNOUT=path.join(REPO,'GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE/agng3z-gothic',RUN,'bridge-recovery-20261012');
// RUNOUT is a future separate run root; it is not created by this package.
