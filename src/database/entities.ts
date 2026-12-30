import {
  Entity,
  Column,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  ManyToOne,
  JoinColumn,
  Unique,
} from 'typeorm';

@Entity('sites')
@Unique('sites_origin_path_prefix_key', ['origin', 'pathPrefix'])
export class Site {
  @PrimaryColumn('text') id: string;
  @Column('text') name: string;
  @Column('text') origin: string;
  @Column('text', { name: 'path_prefix', default: '/' }) pathPrefix: string;
  @Column('bigint', { name: 'created_at' }) createdAt: string;
}

@Entity('visits')
@Unique(['siteId', 'eventId'])
export class Visit {
  @PrimaryGeneratedColumn({ type: 'bigint' }) id: string;
  @Column('text', { name: 'site_id' }) siteId: string;
  @ManyToOne(() => Site, { nullable: false })
  @JoinColumn({ name: 'site_id' })
  site: Site;
  @Column('text', { name: 'event_id' }) eventId: string;
  @Column('text', { name: 'visitor_id' }) visitorId: string;
  @Column('bigint', { name: 'visited_at' }) visitedAt: string;
  @Column('text') path: string;
  @Column('text') ip: string;
  @Column('text') device: string;
  @Column('text') browser: string;
}
