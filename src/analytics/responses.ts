import { ApiProperty } from '@nestjs/swagger';
import { NewSite } from './sites/sites.service';
class Page {
  @ApiProperty() page: number;
  @ApiProperty({ maximum: 100 }) size: number;
  @ApiProperty() total: number;
  @ApiProperty() totalPages: number;
}
class RegisteredSite extends NewSite {
  @ApiProperty({ example: 'demo_web1' }) id: string;
}
export class SavedSite {
  @ApiProperty() site: RegisteredSite;
}
class SiteSummary extends RegisteredSite {
  @ApiProperty() pathPrefix: string;
  @ApiProperty() createdAt: number;
  @ApiProperty({ format: 'date-time' }) createdAtIso: string;
  @ApiProperty() totalVisits: number;
  @ApiProperty({ type: Number, nullable: true }) lastVisit: number | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastVisitIso: string | null;
}
export class WebsitePage extends Page {
  @ApiProperty({ type: [SiteSummary] }) sites: SiteSummary[];
  @ApiProperty({ format: 'date' }) today: string;
  @ApiProperty() origin: string;
  @ApiProperty() collectorOrigin: string;
  @ApiProperty() demo: boolean;
}
class Entry {
  @ApiProperty() id: string;
  @ApiProperty() siteId: string;
  @ApiProperty() siteName: string;
  @ApiProperty() visitedAt: number;
  @ApiProperty({ format: 'date-time' }) visitedAtIso: string;
  @ApiProperty({ example: '192.0.2.10' }) ip: string;
  @ApiProperty() path: string;
  @ApiProperty() device: string;
  @ApiProperty() browser: string;
}
export class VisitPage extends Page {
  @ApiProperty({ type: [Entry] }) rows: Entry[];
}
class Totals {
  @ApiProperty() totalVisits: number;
  @ApiProperty() uniqueVisitors: number;
  @ApiProperty() returningVisitors: number;
  @ApiProperty() visitsPerVisitor: number;
}
class Day extends Totals {
  @ApiProperty({ format: 'date' }) date: string;
}
class Bucket {
  @ApiProperty() name: string;
  @ApiProperty() count: number;
  @ApiProperty() percentage: number;
}
class TopSite {
  @ApiProperty() siteId: string;
  @ApiProperty() totalVisits: number;
  @ApiProperty() uniqueVisitors: number;
}
export class Report {
  @ApiProperty() summary: Totals;
  @ApiProperty() previous: Totals;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number', nullable: true },
    description:
      'Change in percent per metric, null when the previous value was zero',
  })
  changes: Record<string, number | null>;
  @ApiProperty({ type: [Day] }) daily: Day[];
  @ApiProperty({ type: [Bucket] }) browsers: Bucket[];
  @ApiProperty({ type: [Bucket] }) devices: Bucket[];
  @ApiProperty({ type: [TopSite], maxItems: 100 }) websites: TopSite[];
  @ApiProperty() websiteCount: number;
}
