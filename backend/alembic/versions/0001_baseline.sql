CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;

COMMENT ON EXTENSION btree_gist IS 'support for indexing common datatypes in GiST';

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';

CREATE FUNCTION public.revisions_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ BEGIN RAISE EXCEPTION 'revisions are append-only'; END $$;

CREATE TABLE public.alerts (
    id uuid NOT NULL,
    asset_id uuid NOT NULL,
    check_id uuid,
    severity character varying(8) NOT NULL,
    title character varying(300) NOT NULL,
    detail text DEFAULT ''::text NOT NULL,
    state character varying(10) DEFAULT 'open'::character varying NOT NULL,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    acked_at timestamp with time zone,
    acked_by_id uuid,
    resolved_at timestamp with time zone,
    resolved_by_id uuid,
    dedup_key character varying(120) NOT NULL,
    note text,
    CONSTRAINT ck_alerts_severity CHECK (((severity)::text = ANY ((ARRAY['down'::character varying, 'warn'::character varying, 'info'::character varying])::text[]))),
    CONSTRAINT ck_alerts_state CHECK (((state)::text = ANY ((ARRAY['open'::character varying, 'ack'::character varying, 'resolved'::character varying])::text[])))
);

CREATE TABLE public.asset_comments (
    id uuid NOT NULL,
    asset_id uuid NOT NULL,
    author_id uuid NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    edited_at timestamp with time zone,
    deleted_at timestamp with time zone,
    deleted_by_id uuid,
    CONSTRAINT ck_asset_comments_body CHECK (((length(body) >= 1) AND (length(body) <= 2000)))
);

CREATE TABLE public.asset_events (
    id uuid NOT NULL,
    asset_id uuid NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid,
    kind character varying(32) NOT NULL,
    before jsonb,
    after jsonb,
    reason character varying(500),
    CONSTRAINT ck_asset_events_kind CHECK (((kind)::text = ANY ((ARRAY['created'::character varying, 'updated'::character varying, 'moved'::character varying, 'deleted'::character varying, 'restored'::character varying, 'lifecycle_changed'::character varying, 'imported'::character varying, 'asset_flag_changed'::character varying, 'reverted'::character varying, 'handed_over'::character varying, 'returned'::character varying, 'shipped'::character varying, 'site_transferred'::character varying])::text[])))
);

CREATE TABLE public.asset_placements (
    asset_id uuid NOT NULL,
    mode character varying(16) NOT NULL,
    floor_id uuid,
    room_id uuid,
    x_m numeric(7,3),
    y_m numeric(7,3),
    z_m numeric(7,3),
    rotation_deg numeric(6,2),
    mount character varying(16),
    container_id uuid,
    u_start integer,
    u_height integer,
    local_x_m numeric(7,3),
    local_y_m numeric(7,3),
    local_z_m numeric(7,3),
    version integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_placement_mode CHECK (((mode)::text = ANY ((ARRAY['floor'::character varying, 'rack_u'::character varying, 'container'::character varying, 'unplaced'::character varying])::text[]))),
    CONSTRAINT ck_placement_mount CHECK (((mount IS NULL) OR ((mount)::text = ANY ((ARRAY['floor'::character varying, 'desk'::character varying, 'wall'::character varying, 'ceiling'::character varying])::text[])))),
    CONSTRAINT ck_placement_not_self CHECK (((container_id IS NULL) OR (container_id <> asset_id))),
    CONSTRAINT ck_placement_shape CHECK (((((mode)::text = 'floor'::text) AND (floor_id IS NOT NULL) AND (x_m IS NOT NULL) AND (y_m IS NOT NULL) AND (container_id IS NULL) AND (u_start IS NULL)) OR (((mode)::text = 'rack_u'::text) AND (container_id IS NOT NULL) AND (floor_id IS NULL) AND (u_start >= 1) AND (u_height >= 1)) OR (((mode)::text = 'container'::text) AND (container_id IS NOT NULL) AND (floor_id IS NULL) AND (u_start IS NULL)) OR (((mode)::text = 'unplaced'::text) AND (floor_id IS NULL) AND (container_id IS NULL) AND (u_start IS NULL))))
);

CREATE TABLE public.asset_status (
    asset_id uuid NOT NULL,
    status character varying(12) NOT NULL,
    since timestamp with time zone DEFAULT now() NOT NULL,
    last_check_at timestamp with time zone,
    reason text DEFAULT ''::text NOT NULL,
    CONSTRAINT ck_asset_status_status CHECK (((status)::text = ANY ((ARRAY['ok'::character varying, 'warn'::character varying, 'down'::character varying, 'nodata'::character varying, 'maintenance'::character varying])::text[])))
);

CREATE TABLE public.asset_types (
    code character varying(32) NOT NULL,
    name_th character varying(64) NOT NULL,
    name_en character varying(64) NOT NULL,
    icon character varying(16) NOT NULL,
    color character varying(16) NOT NULL,
    default_w_m numeric(6,3) NOT NULL,
    default_d_m numeric(6,3) NOT NULL,
    default_h_m numeric(6,3) NOT NULL,
    rack_mountable boolean DEFAULT false NOT NULL,
    default_u_height integer,
    is_container boolean DEFAULT false NOT NULL,
    monitorable boolean DEFAULT false NOT NULL,
    default_check character varying(32),
    is_active boolean DEFAULT true NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    category character varying(16) DEFAULT 'other'::character varying NOT NULL
);

CREATE TABLE public.assets (
    id uuid NOT NULL,
    asset_code character varying(64),
    name character varying(200) NOT NULL,
    type_code character varying(32) NOT NULL,
    vendor character varying(100),
    model character varying(200),
    serial_no character varying(100),
    service_tag character varying(100),
    hostname character varying(253),
    ip_address inet,
    mac_address macaddr,
    os_firmware character varying(200),
    department_id uuid,
    custodian character varying(200),
    purchase_date date,
    warranty_end date,
    purchase_price numeric(12,2),
    lifecycle character varying(16) DEFAULT 'in_use'::character varying NOT NULL,
    notes text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    deleted_at timestamp with time zone,
    deleted_by_id uuid,
    delete_reason character varying(500),
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_id uuid,
    updated_by_id uuid,
    is_asset boolean DEFAULT true NOT NULL,
    invoice_no character varying(100),
    invoice_date date,
    site_id uuid DEFAULT '00000000-0000-0000-0000-000000000001'::uuid NOT NULL,
    CONSTRAINT ck_assets_lifecycle CHECK (((lifecycle)::text = ANY ((ARRAY['in_use'::character varying, 'spare'::character varying, 'in_repair'::character varying, 'retired'::character varying, 'disposed'::character varying])::text[]))),
    CONSTRAINT ck_assets_price CHECK (((purchase_price IS NULL) OR (purchase_price >= (0)::numeric)))
);

CREATE TABLE public.attachments (
    id uuid NOT NULL,
    owner_type character varying(32) NOT NULL,
    owner_id uuid NOT NULL,
    kind character varying(32) NOT NULL,
    filename character varying(255) NOT NULL,
    mime character varying(64) NOT NULL,
    size_bytes integer NOT NULL,
    sha256 character varying(64) NOT NULL,
    storage_name character varying(64) NOT NULL,
    width_px integer,
    height_px integer,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.audit_log (
    id bigint NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid,
    table_name character varying(64) NOT NULL,
    row_id character varying(64),
    action character varying(32) NOT NULL,
    diff jsonb,
    ip inet
);

ALTER TABLE public.audit_log ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.buildings (
    id uuid NOT NULL,
    code character varying(32) NOT NULL,
    name character varying(128) NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    site_id uuid DEFAULT '00000000-0000-0000-0000-000000000001'::uuid NOT NULL
);

CREATE TABLE public.check_results (
    id bigint NOT NULL,
    check_id uuid NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    ok boolean NOT NULL,
    latency_ms numeric(10,2),
    detail text DEFAULT ''::text NOT NULL
);

ALTER TABLE public.check_results ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.check_results_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.check_rollups_hourly (
    check_id uuid NOT NULL,
    hour timestamp with time zone NOT NULL,
    samples integer NOT NULL,
    ok_samples integer NOT NULL,
    avg_latency_ms numeric(10,2)
);

CREATE TABLE public.departments (
    id uuid NOT NULL,
    code character varying(32) NOT NULL,
    name character varying(128) NOT NULL,
    parent_id uuid,
    kind character varying(16) DEFAULT 'department'::character varying NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT ck_departments_kind CHECK (((kind)::text = ANY ((ARRAY['line'::character varying, 'division'::character varying, 'department'::character varying])::text[])))
);

CREATE TABLE public.fixtures (
    id uuid NOT NULL,
    floor_id uuid NOT NULL,
    room_id uuid,
    kind character varying(16) NOT NULL,
    x_m numeric(7,3) NOT NULL,
    y_m numeric(7,3) NOT NULL,
    z_m numeric(7,3) DEFAULT '0'::numeric NOT NULL,
    w_m numeric(7,3) NOT NULL,
    d_m numeric(7,3) NOT NULL,
    h_m numeric(7,3) NOT NULL,
    rotation_deg numeric(6,2) DEFAULT '0'::numeric NOT NULL,
    props jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_fixtures_kind CHECK (((kind)::text = ANY ((ARRAY['wall'::character varying, 'glass_wall'::character varying, 'partition'::character varying, 'door'::character varying, 'opening'::character varying, 'window'::character varying, 'desk'::character varying, 'cabinet'::character varying, 'label'::character varying, 'column'::character varying, 'decor'::character varying])::text[])))
);

CREATE TABLE public.floor_plan_images (
    id uuid NOT NULL,
    floor_id uuid NOT NULL,
    attachment_id uuid NOT NULL,
    x_m numeric(7,3) NOT NULL,
    y_m numeric(7,3) NOT NULL,
    width_m numeric(7,3) NOT NULL,
    depth_m numeric(7,3) NOT NULL,
    opacity numeric(3,2) DEFAULT 0.5 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_plan_images_opacity CHECK (((opacity >= (0)::numeric) AND (opacity <= (1)::numeric))),
    CONSTRAINT ck_plan_images_size CHECK (((width_m > (0)::numeric) AND (depth_m > (0)::numeric)))
);

CREATE TABLE public.floors (
    id uuid NOT NULL,
    building_id uuid NOT NULL,
    level integer NOT NULL,
    name character varying(64) NOT NULL,
    width_m numeric(7,3) NOT NULL,
    depth_m numeric(7,3) NOT NULL,
    height_m numeric(7,3) DEFAULT 2.7 NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.import_jobs (
    id uuid NOT NULL,
    kind character varying(32) DEFAULT 'assets'::character varying NOT NULL,
    filename character varying(255) NOT NULL,
    sha256 character varying(64) NOT NULL,
    size_bytes integer NOT NULL,
    status character varying(16) DEFAULT 'dry_run'::character varying NOT NULL,
    report jsonb DEFAULT '{}'::jsonb NOT NULL,
    result jsonb,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    committed_by uuid,
    committed_at timestamp with time zone,
    CONSTRAINT ck_import_jobs_status CHECK (((status)::text = ANY ((ARRAY['dry_run'::character varying, 'committed'::character varying])::text[])))
);

CREATE TABLE public.maintenance_windows (
    id uuid NOT NULL,
    asset_id uuid,
    floor_id uuid,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    reason character varying(500) NOT NULL,
    created_by_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    cancelled_at timestamp with time zone,
    cancelled_by_id uuid,
    CONSTRAINT ck_mw_range CHECK ((ends_at > starts_at)),
    CONSTRAINT ck_mw_target CHECK (((asset_id IS NULL) <> (floor_id IS NULL)))
);

CREATE TABLE public.mfa_backup_codes (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    code_hash text NOT NULL,
    used_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.mfa_challenges (
    id character varying(64) NOT NULL,
    user_id uuid NOT NULL,
    purpose character varying(8) NOT NULL,
    ip inet,
    attempts integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    pending_secret_enc bytea,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_mfa_challenges_purpose CHECK (((purpose)::text = ANY ((ARRAY['login'::character varying, 'setup'::character varying, 'reenroll'::character varying])::text[])))
);

CREATE TABLE public.monitor_checks (
    id uuid NOT NULL,
    asset_id uuid NOT NULL,
    kind character varying(8) NOT NULL,
    target character varying(253) NOT NULL,
    port integer,
    path character varying(512),
    interval_s integer DEFAULT 60 NOT NULL,
    timeout_ms integer DEFAULT 2000 NOT NULL,
    fail_threshold integer DEFAULT 3 NOT NULL,
    warn_latency_ms integer DEFAULT 200 NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_checks_interval CHECK ((interval_s >= 30)),
    CONSTRAINT ck_checks_kind CHECK (((kind)::text = ANY ((ARRAY['icmp'::character varying, 'tcp'::character varying, 'http'::character varying, 'zabbix'::character varying])::text[]))),
    CONSTRAINT ck_checks_port CHECK (((port IS NULL) OR ((port >= 1) AND (port <= 65535))))
);

CREATE TABLE public.monitor_heartbeat (
    id smallint NOT NULL,
    beat_at timestamp with time zone NOT NULL,
    started_at timestamp with time zone NOT NULL,
    pid integer NOT NULL,
    host character varying(255) DEFAULT ''::character varying NOT NULL,
    checks integer DEFAULT 0 NOT NULL,
    CONSTRAINT ck_monitor_heartbeat_single CHECK ((id = 1))
);

CREATE SEQUENCE public.monitor_heartbeat_id_seq
    AS smallint
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.monitor_heartbeat_id_seq OWNED BY public.monitor_heartbeat.id;

CREATE TABLE public.network_links (
    id uuid NOT NULL,
    a_asset_id uuid NOT NULL,
    a_port character varying(32) NOT NULL,
    b_asset_id uuid NOT NULL,
    b_port character varying(32),
    medium character varying(8) DEFAULT 'utp'::character varying NOT NULL,
    vlan character varying(64),
    note text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    removed_at timestamp with time zone,
    removed_by uuid,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT ck_network_links_medium CHECK (((medium)::text = ANY ((ARRAY['utp'::character varying, 'fiber'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT ck_network_links_two_ends CHECK ((a_asset_id <> b_asset_id))
);

CREATE TABLE public.notify_outbox (
    id uuid NOT NULL,
    alert_id uuid,
    event character varying(10) NOT NULL,
    sender character varying(254) NOT NULL,
    recipients character varying(254)[] NOT NULL,
    subject character varying(300) NOT NULL,
    body text NOT NULL,
    status character varying(8) DEFAULT 'pending'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text DEFAULT ''::text NOT NULL,
    next_try_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    channel character varying(8) DEFAULT 'email'::character varying NOT NULL,
    CONSTRAINT ck_notify_outbox_channel CHECK (((channel)::text = ANY ((ARRAY['email'::character varying, 'teams'::character varying, 'discord'::character varying])::text[]))),
    CONSTRAINT ck_notify_outbox_event CHECK (((event)::text = ANY ((ARRAY['opened'::character varying, 'resolved'::character varying, 'test'::character varying, 'reminder'::character varying])::text[]))),
    CONSTRAINT ck_notify_outbox_status CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'sent'::character varying, 'failed'::character varying, 'expired'::character varying])::text[])))
);

CREATE TABLE public.notify_settings (
    id integer NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    sender character varying(254) DEFAULT ''::character varying NOT NULL,
    recipients character varying(254)[] NOT NULL,
    min_severity character varying(8) DEFAULT 'down'::character varying NOT NULL,
    on_resolve boolean DEFAULT true NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by_id uuid,
    teams_enabled boolean DEFAULT false NOT NULL,
    teams_url_enc bytea,
    teams_url_hint character varying(8),
    discord_enabled boolean DEFAULT false NOT NULL,
    discord_url_enc bytea,
    discord_url_hint character varying(8),
    CONSTRAINT ck_notify_settings_severity CHECK (((min_severity)::text = ANY ((ARRAY['down'::character varying, 'warn'::character varying])::text[]))),
    CONSTRAINT ck_notify_settings_single CHECK ((id = 1))
);

CREATE SEQUENCE public.notify_settings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.notify_settings_id_seq OWNED BY public.notify_settings.id;

CREATE TABLE public.racks (
    asset_id uuid NOT NULL,
    u_capacity integer,
    inner_w_m numeric(7,3),
    inner_d_m numeric(7,3),
    title character varying(80),
    subtitle character varying(80),
    CONSTRAINT ck_racks_u_capacity CHECK (((u_capacity IS NULL) OR ((u_capacity >= 1) AND (u_capacity <= 60))))
);

CREATE TABLE public.revisions (
    id bigint NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid,
    request_id text,
    entity text NOT NULL,
    entity_id uuid NOT NULL,
    action text NOT NULL,
    before jsonb,
    after jsonb,
    reverts_id bigint,
    CONSTRAINT ck_revisions_action CHECK ((action = ANY (ARRAY['create'::text, 'update'::text, 'delete'::text, 'restore'::text, 'revert'::text]))),
    CONSTRAINT ck_revisions_entity CHECK ((entity = ANY (ARRAY['asset'::text, 'placement'::text, 'room'::text, 'fixture'::text, 'floor'::text, 'monitor_check'::text, 'network_link'::text])))
);

ALTER TABLE public.revisions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.revisions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.rooms (
    id uuid NOT NULL,
    floor_id uuid NOT NULL,
    name character varying(128) NOT NULL,
    kind character varying(16) NOT NULL,
    polygon jsonb NOT NULL,
    color character varying(16),
    label_th character varying(128),
    label_en character varying(128),
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    label_x_m numeric(7,3),
    label_y_m numeric(7,3),
    CONSTRAINT ck_rooms_kind CHECK (((kind)::text = ANY ((ARRAY['office'::character varying, 'electrical'::character varying, 'server'::character varying, 'meeting'::character varying, 'storage'::character varying, 'corridor'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT ck_rooms_label_pos CHECK (((label_x_m IS NULL) = (label_y_m IS NULL)))
);

CREATE TABLE public.sessions (
    id character varying(64) NOT NULL,
    user_id uuid NOT NULL,
    csrf_token character varying(64) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    last_seen_at timestamp with time zone NOT NULL,
    ip inet,
    user_agent character varying(256),
    presence_view text,
    presence_floor_id uuid
);

CREATE TABLE public.site_transfer_counters (
    year_be integer NOT NULL,
    last integer DEFAULT 0 NOT NULL
);

CREATE SEQUENCE public.site_transfer_counters_year_be_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.site_transfer_counters_year_be_seq OWNED BY public.site_transfer_counters.year_be;

CREATE TABLE public.site_transfer_items (
    transfer_id uuid NOT NULL,
    asset_id uuid NOT NULL,
    from_floor_id uuid,
    from_label character varying(200) DEFAULT ''::character varying NOT NULL
);

CREATE TABLE public.site_transfers (
    id uuid NOT NULL,
    no character varying(20) NOT NULL,
    from_site_id uuid NOT NULL,
    to_site_id uuid NOT NULL,
    transfer_on date NOT NULL,
    reason character varying(500) DEFAULT ''::character varying NOT NULL,
    sender character varying(200) DEFAULT ''::character varying NOT NULL,
    receiver character varying(200) DEFAULT ''::character varying NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    cancelled_at timestamp with time zone,
    CONSTRAINT ck_site_transfers_sites CHECK ((from_site_id <> to_site_id))
);

CREATE TABLE public.sites (
    id uuid NOT NULL,
    code character varying(16) NOT NULL,
    name character varying(200) NOT NULL,
    kind character varying(16) DEFAULT 'construction'::character varying NOT NULL,
    province_code character varying(2),
    address text DEFAULT ''::text NOT NULL,
    lat numeric(8,5),
    lon numeric(8,5),
    contact_name character varying(200) DEFAULT ''::character varying NOT NULL,
    contact_phone text DEFAULT ''::text NOT NULL,
    status character varying(8) DEFAULT 'active'::character varying NOT NULL,
    opened_on date,
    closed_on date,
    close_reason character varying(500) DEFAULT ''::character varying NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    notify_recipients character varying(254)[] DEFAULT '{}'::character varying[] NOT NULL,
    contact_hours character varying(200) DEFAULT ''::character varying NOT NULL,
    contact_email text DEFAULT ''::text NOT NULL,
    CONSTRAINT ck_sites_closed_on CHECK ((((status)::text = 'closed'::text) = (closed_on IS NOT NULL))),
    CONSTRAINT ck_sites_kind CHECK (((kind)::text = ANY ((ARRAY['hq'::character varying, 'construction'::character varying, 'branch'::character varying, 'warehouse'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT ck_sites_lat CHECK (((lat IS NULL) OR ((lat >= ('-90'::integer)::numeric) AND (lat <= (90)::numeric)))),
    CONSTRAINT ck_sites_lon CHECK (((lon IS NULL) OR ((lon >= ('-180'::integer)::numeric) AND (lon <= (180)::numeric)))),
    CONSTRAINT ck_sites_status CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'closed'::character varying])::text[])))
);

CREATE TABLE public.trusted_devices (
    id character varying(64) NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    last_used_at timestamp with time zone,
    user_agent character varying(256),
    ip inet
);

CREATE TABLE public.users (
    id uuid NOT NULL,
    username character varying(64) NOT NULL,
    display_name character varying(128) NOT NULL,
    email text,
    auth_source character varying(8) DEFAULT 'local'::character varying NOT NULL,
    password_hash character varying(255),
    role character varying(16) NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    must_change_password boolean DEFAULT false NOT NULL,
    failed_logins integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    last_login_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    mfa_secret_enc bytea,
    mfa_enabled_at timestamp with time zone,
    mfa_last_step bigint,
    site_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    oidc_oid character varying(36),
    oidc_tid character varying(36),
    expires_at timestamp with time zone,
    CONSTRAINT ck_users_auth_source CHECK (((auth_source)::text = ANY ((ARRAY['local'::character varying, 'ad'::character varying])::text[]))),
    CONSTRAINT ck_users_role CHECK (((role)::text = ANY ((ARRAY['admin'::character varying, 'it_system'::character varying, 'it_support'::character varying, 'it_operator'::character varying])::text[]))),
    CONSTRAINT ck_users_username_lower CHECK (((username)::text = lower((username)::text)))
);

ALTER TABLE ONLY public.monitor_heartbeat ALTER COLUMN id SET DEFAULT nextval('public.monitor_heartbeat_id_seq'::regclass);

ALTER TABLE ONLY public.notify_settings ALTER COLUMN id SET DEFAULT nextval('public.notify_settings_id_seq'::regclass);

ALTER TABLE ONLY public.site_transfer_counters ALTER COLUMN year_be SET DEFAULT nextval('public.site_transfer_counters_year_be_seq'::regclass);

ALTER TABLE ONLY public.alerts
    ADD CONSTRAINT alerts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.asset_comments
    ADD CONSTRAINT asset_comments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.asset_events
    ADD CONSTRAINT asset_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.asset_placements
    ADD CONSTRAINT asset_placements_no_u_overlap EXCLUDE USING gist (container_id WITH =, int4range(u_start, (u_start + u_height)) WITH &&) WHERE (((mode)::text = 'rack_u'::text)) DEFERRABLE;

ALTER TABLE ONLY public.asset_placements
    ADD CONSTRAINT asset_placements_pkey PRIMARY KEY (asset_id);

ALTER TABLE ONLY public.asset_status
    ADD CONSTRAINT asset_status_pkey PRIMARY KEY (asset_id);

ALTER TABLE ONLY public.asset_types
    ADD CONSTRAINT asset_types_pkey PRIMARY KEY (code);

ALTER TABLE ONLY public.assets
    ADD CONSTRAINT assets_asset_code_key UNIQUE (asset_code);

ALTER TABLE ONLY public.assets
    ADD CONSTRAINT assets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.attachments
    ADD CONSTRAINT attachments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.attachments
    ADD CONSTRAINT attachments_storage_name_key UNIQUE (storage_name);

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.buildings
    ADD CONSTRAINT buildings_code_key UNIQUE (code);

ALTER TABLE ONLY public.buildings
    ADD CONSTRAINT buildings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.check_results
    ADD CONSTRAINT check_results_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.check_rollups_hourly
    ADD CONSTRAINT check_rollups_hourly_pkey PRIMARY KEY (check_id, hour);

ALTER TABLE ONLY public.departments
    ADD CONSTRAINT departments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.fixtures
    ADD CONSTRAINT fixtures_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.floor_plan_images
    ADD CONSTRAINT floor_plan_images_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.floors
    ADD CONSTRAINT floors_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.import_jobs
    ADD CONSTRAINT import_jobs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.maintenance_windows
    ADD CONSTRAINT maintenance_windows_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mfa_backup_codes
    ADD CONSTRAINT mfa_backup_codes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mfa_challenges
    ADD CONSTRAINT mfa_challenges_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.monitor_checks
    ADD CONSTRAINT monitor_checks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.monitor_heartbeat
    ADD CONSTRAINT monitor_heartbeat_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.network_links
    ADD CONSTRAINT network_links_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.notify_outbox
    ADD CONSTRAINT notify_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.notify_settings
    ADD CONSTRAINT notify_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.racks
    ADD CONSTRAINT racks_pkey PRIMARY KEY (asset_id);

ALTER TABLE ONLY public.revisions
    ADD CONSTRAINT revisions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rooms
    ADD CONSTRAINT rooms_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.site_transfer_counters
    ADD CONSTRAINT site_transfer_counters_pkey PRIMARY KEY (year_be);

ALTER TABLE ONLY public.site_transfer_items
    ADD CONSTRAINT site_transfer_items_pkey PRIMARY KEY (transfer_id, asset_id);

ALTER TABLE ONLY public.site_transfers
    ADD CONSTRAINT site_transfers_no_key UNIQUE (no);

ALTER TABLE ONLY public.site_transfers
    ADD CONSTRAINT site_transfers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sites
    ADD CONSTRAINT sites_code_key UNIQUE (code);

ALTER TABLE ONLY public.sites
    ADD CONSTRAINT sites_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trusted_devices
    ADD CONSTRAINT trusted_devices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.departments
    ADD CONSTRAINT uq_departments_kind_code UNIQUE (kind, code);

ALTER TABLE ONLY public.floors
    ADD CONSTRAINT uq_floors_building_level UNIQUE (building_id, level);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_oidc_oid_key UNIQUE (oidc_oid);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_username_key UNIQUE (username);

CREATE INDEX ix_alerts_asset_id ON public.alerts USING btree (asset_id);

CREATE INDEX ix_alerts_state_opened ON public.alerts USING btree (state, opened_at);

CREATE INDEX ix_asset_comments_asset ON public.asset_comments USING btree (asset_id, created_at DESC);

CREATE INDEX ix_asset_events_asset_id ON public.asset_events USING btree (asset_id, at);

CREATE INDEX ix_asset_placements_container_id ON public.asset_placements USING btree (container_id);

CREATE INDEX ix_asset_placements_floor_id ON public.asset_placements USING btree (floor_id);

CREATE INDEX ix_assets_asset_code_trgm ON public.assets USING gin (lower((asset_code)::text) public.gin_trgm_ops);

CREATE INDEX ix_assets_hostname_trgm ON public.assets USING gin (lower((hostname)::text) public.gin_trgm_ops);

CREATE INDEX ix_assets_ip_address ON public.assets USING btree (ip_address);

CREATE INDEX ix_assets_live ON public.assets USING btree (deleted_at) WHERE (deleted_at IS NULL);

CREATE INDEX ix_assets_name_trgm ON public.assets USING gin (lower((name)::text) public.gin_trgm_ops);

CREATE INDEX ix_assets_serial_no_trgm ON public.assets USING gin (lower((serial_no)::text) public.gin_trgm_ops);

CREATE INDEX ix_assets_service_tag_trgm ON public.assets USING gin (lower((service_tag)::text) public.gin_trgm_ops);

CREATE INDEX ix_assets_site_id ON public.assets USING btree (site_id);

CREATE INDEX ix_assets_type_code ON public.assets USING btree (type_code);

CREATE INDEX ix_attachments_owner ON public.attachments USING btree (owner_type, owner_id);

CREATE INDEX ix_audit_log_at ON public.audit_log USING btree (at);

CREATE INDEX ix_check_results_check_at ON public.check_results USING btree (check_id, at DESC);

CREATE INDEX ix_departments_parent_id ON public.departments USING btree (parent_id);

CREATE INDEX ix_fixtures_floor_id ON public.fixtures USING btree (floor_id);

CREATE INDEX ix_floor_plan_images_floor_id ON public.floor_plan_images USING btree (floor_id);

CREATE INDEX ix_maintenance_windows_asset_id ON public.maintenance_windows USING btree (asset_id);

CREATE INDEX ix_maintenance_windows_floor_id ON public.maintenance_windows USING btree (floor_id);

CREATE INDEX ix_mfa_backup_codes_user_id ON public.mfa_backup_codes USING btree (user_id);

CREATE INDEX ix_mfa_challenges_user_id ON public.mfa_challenges USING btree (user_id);

CREATE INDEX ix_monitor_checks_asset_id ON public.monitor_checks USING btree (asset_id);

CREATE INDEX ix_network_links_a ON public.network_links USING btree (a_asset_id);

CREATE INDEX ix_network_links_b ON public.network_links USING btree (b_asset_id);

CREATE INDEX ix_notify_outbox_due ON public.notify_outbox USING btree (status, next_try_at);

CREATE INDEX ix_revisions_at ON public.revisions USING btree (at DESC);

CREATE INDEX ix_revisions_entity ON public.revisions USING btree (entity, entity_id, at DESC);

CREATE INDEX ix_revisions_reverts ON public.revisions USING btree (reverts_id);

CREATE INDEX ix_rooms_floor_id ON public.rooms USING btree (floor_id);

CREATE INDEX ix_sessions_user_id ON public.sessions USING btree (user_id);

CREATE INDEX ix_site_transfer_items_asset_id ON public.site_transfer_items USING btree (asset_id);

CREATE INDEX ix_site_transfers_from_site_id ON public.site_transfers USING btree (from_site_id);

CREATE INDEX ix_site_transfers_to_site_id ON public.site_transfers USING btree (to_site_id);

CREATE INDEX ix_trusted_devices_user_id ON public.trusted_devices USING btree (user_id);

CREATE UNIQUE INDEX uq_alerts_dedup_unresolved ON public.alerts USING btree (dedup_key) WHERE ((state)::text <> 'resolved'::text);

CREATE UNIQUE INDEX uq_import_jobs_committed_sha ON public.import_jobs USING btree (sha256) WHERE ((status)::text = 'committed'::text);

CREATE UNIQUE INDEX uq_network_links_a_port ON public.network_links USING btree (a_asset_id, a_port) WHERE (removed_at IS NULL);

CREATE UNIQUE INDEX uq_network_links_b_port ON public.network_links USING btree (b_asset_id, b_port) WHERE ((removed_at IS NULL) AND (b_port IS NOT NULL));

CREATE UNIQUE INDEX uq_plan_images_one_active ON public.floor_plan_images USING btree (floor_id) WHERE is_active;

CREATE TRIGGER revisions_append_only BEFORE DELETE OR UPDATE ON public.revisions FOR EACH ROW EXECUTE FUNCTION public.revisions_append_only();

ALTER TABLE ONLY public.alerts
    ADD CONSTRAINT alerts_acked_by_id_fkey FOREIGN KEY (acked_by_id) REFERENCES public.users(id);

ALTER TABLE ONLY public.alerts
    ADD CONSTRAINT alerts_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES public.assets(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.alerts
    ADD CONSTRAINT alerts_check_id_fkey FOREIGN KEY (check_id) REFERENCES public.monitor_checks(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.alerts
    ADD CONSTRAINT alerts_resolved_by_id_fkey FOREIGN KEY (resolved_by_id) REFERENCES public.users(id);

ALTER TABLE ONLY public.asset_comments
    ADD CONSTRAINT asset_comments_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES public.assets(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.asset_comments
    ADD CONSTRAINT asset_comments_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.users(id);

ALTER TABLE ONLY public.asset_comments
    ADD CONSTRAINT asset_comments_deleted_by_id_fkey FOREIGN KEY (deleted_by_id) REFERENCES public.users(id);

ALTER TABLE ONLY public.asset_events
    ADD CONSTRAINT asset_events_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES public.assets(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.asset_events
    ADD CONSTRAINT asset_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);

ALTER TABLE ONLY public.asset_placements
    ADD CONSTRAINT asset_placements_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES public.assets(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.asset_placements
    ADD CONSTRAINT asset_placements_container_id_fkey FOREIGN KEY (container_id) REFERENCES public.assets(id);

ALTER TABLE ONLY public.asset_placements
    ADD CONSTRAINT asset_placements_floor_id_fkey FOREIGN KEY (floor_id) REFERENCES public.floors(id);

ALTER TABLE ONLY public.asset_placements
    ADD CONSTRAINT asset_placements_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.rooms(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.asset_status
    ADD CONSTRAINT asset_status_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES public.assets(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.assets
    ADD CONSTRAINT assets_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id);

ALTER TABLE ONLY public.assets
    ADD CONSTRAINT assets_deleted_by_id_fkey FOREIGN KEY (deleted_by_id) REFERENCES public.users(id);

ALTER TABLE ONLY public.assets
    ADD CONSTRAINT assets_department_id_fkey FOREIGN KEY (department_id) REFERENCES public.departments(id);

ALTER TABLE ONLY public.assets
    ADD CONSTRAINT assets_type_code_fkey FOREIGN KEY (type_code) REFERENCES public.asset_types(code);

ALTER TABLE ONLY public.assets
    ADD CONSTRAINT assets_updated_by_id_fkey FOREIGN KEY (updated_by_id) REFERENCES public.users(id);

ALTER TABLE ONLY public.attachments
    ADD CONSTRAINT attachments_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.check_results
    ADD CONSTRAINT check_results_check_id_fkey FOREIGN KEY (check_id) REFERENCES public.monitor_checks(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.check_rollups_hourly
    ADD CONSTRAINT check_rollups_hourly_check_id_fkey FOREIGN KEY (check_id) REFERENCES public.monitor_checks(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.departments
    ADD CONSTRAINT departments_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.departments(id);

ALTER TABLE ONLY public.fixtures
    ADD CONSTRAINT fixtures_floor_id_fkey FOREIGN KEY (floor_id) REFERENCES public.floors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.fixtures
    ADD CONSTRAINT fixtures_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.rooms(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.assets
    ADD CONSTRAINT fk_assets_site FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.buildings
    ADD CONSTRAINT fk_buildings_site FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.floor_plan_images
    ADD CONSTRAINT floor_plan_images_attachment_id_fkey FOREIGN KEY (attachment_id) REFERENCES public.attachments(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.floor_plan_images
    ADD CONSTRAINT floor_plan_images_floor_id_fkey FOREIGN KEY (floor_id) REFERENCES public.floors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.floors
    ADD CONSTRAINT floors_building_id_fkey FOREIGN KEY (building_id) REFERENCES public.buildings(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.import_jobs
    ADD CONSTRAINT import_jobs_committed_by_fkey FOREIGN KEY (committed_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.import_jobs
    ADD CONSTRAINT import_jobs_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.maintenance_windows
    ADD CONSTRAINT maintenance_windows_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES public.assets(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.maintenance_windows
    ADD CONSTRAINT maintenance_windows_cancelled_by_id_fkey FOREIGN KEY (cancelled_by_id) REFERENCES public.users(id);

ALTER TABLE ONLY public.maintenance_windows
    ADD CONSTRAINT maintenance_windows_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id);

ALTER TABLE ONLY public.maintenance_windows
    ADD CONSTRAINT maintenance_windows_floor_id_fkey FOREIGN KEY (floor_id) REFERENCES public.floors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.mfa_backup_codes
    ADD CONSTRAINT mfa_backup_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.mfa_challenges
    ADD CONSTRAINT mfa_challenges_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.monitor_checks
    ADD CONSTRAINT monitor_checks_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES public.assets(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.network_links
    ADD CONSTRAINT network_links_a_asset_id_fkey FOREIGN KEY (a_asset_id) REFERENCES public.assets(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.network_links
    ADD CONSTRAINT network_links_b_asset_id_fkey FOREIGN KEY (b_asset_id) REFERENCES public.assets(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.network_links
    ADD CONSTRAINT network_links_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.network_links
    ADD CONSTRAINT network_links_removed_by_fkey FOREIGN KEY (removed_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.notify_outbox
    ADD CONSTRAINT notify_outbox_alert_id_fkey FOREIGN KEY (alert_id) REFERENCES public.alerts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.notify_settings
    ADD CONSTRAINT notify_settings_updated_by_id_fkey FOREIGN KEY (updated_by_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.racks
    ADD CONSTRAINT racks_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES public.assets(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.revisions
    ADD CONSTRAINT revisions_reverts_id_fkey FOREIGN KEY (reverts_id) REFERENCES public.revisions(id);

ALTER TABLE ONLY public.revisions
    ADD CONSTRAINT revisions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);

ALTER TABLE ONLY public.rooms
    ADD CONSTRAINT rooms_floor_id_fkey FOREIGN KEY (floor_id) REFERENCES public.floors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_presence_floor_id_fkey FOREIGN KEY (presence_floor_id) REFERENCES public.floors(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.site_transfer_items
    ADD CONSTRAINT site_transfer_items_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES public.assets(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.site_transfer_items
    ADD CONSTRAINT site_transfer_items_from_floor_id_fkey FOREIGN KEY (from_floor_id) REFERENCES public.floors(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.site_transfer_items
    ADD CONSTRAINT site_transfer_items_transfer_id_fkey FOREIGN KEY (transfer_id) REFERENCES public.site_transfers(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.site_transfers
    ADD CONSTRAINT site_transfers_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.site_transfers
    ADD CONSTRAINT site_transfers_from_site_id_fkey FOREIGN KEY (from_site_id) REFERENCES public.sites(id);

ALTER TABLE ONLY public.site_transfers
    ADD CONSTRAINT site_transfers_to_site_id_fkey FOREIGN KEY (to_site_id) REFERENCES public.sites(id);

ALTER TABLE ONLY public.sites
    ADD CONSTRAINT sites_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.trusted_devices
    ADD CONSTRAINT trusted_devices_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('other', 'อื่น ๆ', 'Other', '📦', '#9ca3af', 0.300, 0.300, 0.300, false, NULL, false, false, NULL, true, 210, 'other');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('remote', 'รีโมท', 'Remote', '📦', '#94a3b8', 0.050, 0.150, 0.020, false, NULL, false, false, NULL, true, 340, 'other');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('drone', 'โดรน', 'Drone', '📦', '#334155', 0.350, 0.350, 0.120, false, NULL, false, false, NULL, true, 410, 'other');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('switch', 'สวิตช์', 'Switch', '🔀', '#049fd9', 0.440, 0.250, 0.044, true, 1, false, true, 'icmp', true, 30, 'network');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('router', 'เราเตอร์', 'Router', '📡', '#e1251b', 0.300, 0.200, 0.044, true, 1, false, true, 'icmp', true, 40, 'network');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('firewall', 'ไฟร์วอลล์', 'Firewall', '🛡️', '#da291c', 0.440, 0.300, 0.044, true, 1, false, true, 'icmp', true, 50, 'network');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('fiber', 'กล่องไฟเบอร์', 'Fiber box', '🧵', '#f59e0b', 0.440, 0.250, 0.090, true, 2, false, false, NULL, true, 80, 'network');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('access_point', 'Access Point', 'Access point', '📶', '#22d3ee', 0.200, 0.200, 0.050, false, NULL, false, true, 'icmp', true, 90, 'network');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('router_4g', 'เราเตอร์ 4G', '4G router', '📦', '#e1251b', 0.200, 0.150, 0.040, false, NULL, false, false, NULL, true, 400, 'network');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('rack', 'ตู้ Rack', 'Rack', '🗄️', '#38bdf8', 0.600, 0.600, 0.600, false, NULL, true, false, NULL, true, 0, 'server');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('mini_rack', 'ตู้ย่อย / แรคจิ๋ว', 'Mini rack', '🗃️', '#94a3b8', 0.500, 0.500, 0.620, false, NULL, true, false, NULL, true, 10, 'server');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('server', 'เซิร์ฟเวอร์', 'Server', '🖥️', '#0076ce', 0.440, 0.700, 0.090, true, 2, false, true, 'icmp', true, 20, 'server');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('storage', 'NAS / Storage', 'Storage', '💽', '#a855f7', 0.440, 0.500, 0.090, true, 2, false, true, 'icmp', true, 60, 'server');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('ups', 'เครื่องสำรองไฟ (UPS)', 'UPS', '🔋', '#3dcd58', 0.440, 0.500, 0.090, true, 2, false, true, 'icmp', true, 70, 'server');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('pc', 'คอมพิวเตอร์ (PC)', 'PC', '💻', '#64748b', 0.180, 0.400, 0.380, false, NULL, false, true, 'icmp', true, 150, 'computer');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('laptop', 'โน้ตบุ๊ก', 'Laptop', '💼', '#475569', 0.330, 0.230, 0.020, false, NULL, false, false, NULL, true, 160, 'computer');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('printer', 'เครื่องพิมพ์', 'Printer', '🖨️', '#78716c', 0.450, 0.400, 0.300, false, NULL, false, true, 'icmp', true, 180, 'computer');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('tv_display', 'จอทีวี / Display', 'TV / display', '📺', '#0f172a', 1.200, 0.080, 0.700, false, NULL, false, false, NULL, true, 200, 'computer');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('monitor', 'จอภาพ', 'Monitor', '🔲', '#334155', 0.550, 0.200, 0.400, false, NULL, false, false, NULL, true, 170, 'computer');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('gpu', 'การ์ดจอ', 'Graphics card', '📦', '#76b900', 0.270, 0.110, 0.040, false, NULL, false, false, NULL, true, 300, 'computer');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('storage_external', 'ฮาร์ดดิสก์ภายนอก', 'External storage', '📦', '#a855f7', 0.120, 0.080, 0.020, false, NULL, false, false, NULL, true, 310, 'computer');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('mouse', 'เมาส์', 'Mouse', '📦', '#64748b', 0.070, 0.110, 0.040, false, NULL, false, false, NULL, true, 320, 'computer');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('keyboard', 'คีย์บอร์ด', 'Keyboard', '📦', '#64748b', 0.440, 0.140, 0.030, false, NULL, false, false, NULL, true, 330, 'computer');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('optical_drive', 'ไดรฟ์ CD/DVD', 'Optical drive', '📦', '#94a3b8', 0.140, 0.140, 0.020, false, NULL, false, false, NULL, true, 350, 'computer');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('webcam', 'กล้องเว็บแคม', 'Webcam', '📦', '#0ea5e9', 0.090, 0.050, 0.050, false, NULL, false, false, NULL, true, 370, 'computer');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('tablet', 'แท็บเล็ต', 'Tablet', '📦', '#475569', 0.250, 0.170, 0.010, false, NULL, false, false, NULL, true, 380, 'computer');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('cctv', 'กล้องวงจรปิด', 'CCTV camera', '📹', '#facc15', 0.120, 0.200, 0.120, false, NULL, false, true, 'icmp', true, 100, 'security');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('nvr', 'เครื่องบันทึกกล้อง (NVR)', 'NVR', '📼', '#eab308', 0.380, 0.300, 0.050, true, 1, false, true, 'icmp', true, 110, 'security');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('face_scanner', 'เครื่องสแกนหน้า', 'Face scanner', '🧑‍💼', '#2563eb', 0.100, 0.050, 0.180, false, NULL, false, true, 'icmp', true, 130, 'security');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('door_access', 'ควบคุมการเข้าออก', 'Door access', '🔐', '#cbd5e1', 0.080, 0.040, 0.140, false, NULL, false, false, NULL, true, 140, 'security');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('pabx', 'ตู้สาขาโทรศัพท์', 'PABX', '☎️', '#22c55e', 0.400, 0.120, 0.300, false, NULL, false, true, 'icmp', true, 120, 'comms');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('ip_phone', 'โทรศัพท์ IP', 'IP phone', '📞', '#16a34a', 0.200, 0.200, 0.100, false, NULL, false, true, 'icmp', true, 190, 'comms');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('microphone', 'ไมโครโฟน / ลำโพงประชุม', 'Microphone', '📦', '#0ea5e9', 0.120, 0.120, 0.040, false, NULL, false, false, NULL, true, 360, 'comms');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('smartphone', 'โทรศัพท์มือถือ', 'Smartphone', '📦', '#475569', 0.080, 0.160, 0.010, false, NULL, false, false, NULL, true, 390, 'comms');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('aircon', 'แอร์ติดผนัง (FCU)', 'Wall air conditioner', '❄️', '#38bdf8', 0.900, 0.200, 0.300, false, NULL, false, false, NULL, true, 420, 'facility');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('cdu', 'คอนเดนซิ่งยูนิต (CDU)', 'Condensing unit', '🌀', '#94a3b8', 0.700, 0.700, 1.800, false, NULL, false, false, NULL, true, 430, 'facility');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('dehumidifier', 'เครื่องทำความชื้น', 'Dehumidifier', '💧', '#38bdf8', 0.370, 0.300, 0.600, false, NULL, false, false, NULL, true, 440, 'facility');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('electrical_panel', 'ตู้เมนไฟฟ้า (MDB)', 'Electrical panel', '⚡', '#9ca3af', 0.600, 0.140, 0.900, false, NULL, false, false, NULL, true, 450, 'facility');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('fire_suppression', 'ระบบดับเพลิงแก๊ส', 'Fire suppression', '🧯', '#ef4444', 0.260, 0.260, 0.700, false, NULL, false, false, NULL, true, 460, 'facility');
INSERT INTO public.asset_types (code, name_th, name_en, icon, color, default_w_m, default_d_m, default_h_m, rack_mountable, default_u_height, is_container, monitorable, default_check, is_active, sort, category) VALUES ('env_sensor', 'เซนเซอร์อุณหภูมิ/ความชื้น', 'Temperature/humidity sensor', '🌡️', '#14b8a6', 0.080, 0.030, 0.080, false, NULL, false, false, NULL, true, 470, 'facility');
INSERT INTO public.sites (id, code, name, kind, province_code, address, lat, lon, contact_name, contact_phone, status, opened_on, closed_on, close_reason, notes, sort, created_at, created_by, updated_at, version, notify_recipients, contact_hours, contact_email) VALUES ('00000000-0000-0000-0000-000000000001', 'HQ', 'Head office', 'hq', NULL, '', NULL, NULL, '', '', 'active', NULL, NULL, '', '', 0, '2026-12-23 09:49:13.001474+07', NULL, '2026-12-23 09:49:13.001474+07', 1, '{}', '', '');
