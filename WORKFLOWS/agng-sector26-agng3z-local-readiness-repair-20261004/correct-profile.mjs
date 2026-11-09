// Offline create-once correction; v1 preparation bytes remain preserved.
import {load,reference,create,need} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {OUT} from './prepare.mjs';
import {profileCandidate} from './contracts.mjs';
const prior=reference(OUT+'/OFFLINE_REPAIR_INPUTS.v1.json'),inputs=load(prior),p=load(inputs.profile);
need(inputs.profile.sha256==='3bda612ea1fc204a7988f0a2e61728a60b01c4a0960181ad3c61355006b9b170','PROFILE_PREDECESSOR');
const profile=create(OUT,'EMBEDDING_PROFILE.BOUND_NOT_EVALUATED.v2.json',profileCandidate({...p,profileId:'AGNG3Z_EMBEDDINGGEMMA_85462619_768_CANDIDATE'}));
const facts=create(OUT,'OFFLINE_REPAIR_INPUTS.v2.json',{...inputs,profile,supersedes:prior,correction:'S12 required profileId added; v1 retained, never eligible. Metadata dimensions/model pins unchanged.'});
console.log(JSON.stringify({profile,facts}));
