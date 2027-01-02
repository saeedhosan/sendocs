import { SharedArray } from 'k6/data';
import * as landing from './workloads/landing.js';
import * as auth from './workloads/auth.js';
import * as owner from './workloads/owner.js';
import * as client from './workloads/client.js';
import {
    TARGET_VUS,
    TEST_DURATION,
    WORKLOAD_GROUP,
} from './config.js';

export { handleSummary } from './helpers/summary.js';

const WORKLOADS = { landing, auth, owner, client };
const workload = WORKLOADS[WORKLOAD_GROUP];
const accounts = WORKLOAD_GROUP === 'landing'
    ? null
    : new SharedArray('benchmark-accounts', () => JSON.parse(
        open('./accounts-' + WORKLOAD_GROUP + '.json')
    ));

if (accounts && accounts.length !== TARGET_VUS) {
    throw new Error('Expected ' + TARGET_VUS + ' prepared accounts, found ' + accounts.length + '.');
}

// Highest p95 latency in ms at up to 3,000 users: about 1.5 times the recorded
// baseline in docs/performance.md, as GitHub's runners differ in speed.
const P95_LIMITS = { landing: 400, auth: 5500, owner: 6000, client: 4500 };

function groupThresholds() {
    const thresholds = { workload_http_failed: ['rate<0.01'] };
    if (TARGET_VUS <= 3000) {
        thresholds.workload_http_req_duration = ['p(95)<' + P95_LIMITS[WORKLOAD_GROUP]];
    }
    const names = {
        landing: ['landing_success'],
        auth: ['auth_login_success', 'auth_session_success'],
        owner: ['owner_list_success', 'owner_detail_success'],
        client: ['client_upload_success', 'client_portal_success'],
    };
    names[WORKLOAD_GROUP].forEach((name) => {
        thresholds[name] = ['rate>0.99'];
    });
    return thresholds;
}

export const options = {
    scenarios: {
        workload: {
            executor: 'ramping-vus',
            startVUs: 0,
            stages: [
                { duration: '2m', target: Math.round(TARGET_VUS / 3) },
                { duration: '2m', target: Math.round((TARGET_VUS * 2) / 3) },
                { duration: '2m', target: TARGET_VUS },
                { duration: TEST_DURATION, target: TARGET_VUS },
            ],
            gracefulRampDown: '30s',
            gracefulStop: '30s',
        },
    },
    thresholds: groupThresholds(),
};

export default function () {
    workload.default(accounts);
}
