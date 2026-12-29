import { posthog } from 'posthog-js/no-external';
import { setAnalyticsClient } from './analytics-sdk';

setAnalyticsClient(posthog);

export const loadSurveys = () => import('posthog-js/dist/surveys.js');
