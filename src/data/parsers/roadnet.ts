// Road network for the street-scale markings, built in the worker (see render/roadnet.ts).
import { buildRoadNet, type RawRoad } from '../../render/roadnet';
import { withSurvey, type SurveyTile } from '../../render/roadsurvey';
import type { RoadHint } from '../../render/roadwidth';

export function roadNet(input: { roads: RawRoad[]; lon0: number; lat0: number; hints?: RoadHint[]; survey?: SurveyTile }) {
  const net = buildRoadNet(input.roads, input.lon0, input.lat0, input.hints);
  return input.survey ? withSurvey(net, input.survey, input.lon0, input.lat0) : net;
}
