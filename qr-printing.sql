-- Shivanandu Digital Center QR Print System
create extension if not exists pgcrypto;

-- Customer orders
create table if not exists public.qr_print_orders (
  id uuid primary key default gen_random_uuid(),
  order_id text unique not null,
  customer_name text,
  phone text,
  print_mode text not null
    check (print_mode in ('black_white', 'colour')),
  printer_target text not null
    check (printer_target in ('brother', 'epson')),
  page_count integer not null check (page_count between 1 and 500),
  copies integer not null default 1 check (copies between 1 and 20),
  price_per_page numeric(10,2) not null,
  total_amount numeric(10,2) not null,
  payment_status text not null default 'Pending'
    check (payment_status in ('Pending','Paid','Failed','Refunded')),
  razorpay_order_id text unique,
  razorpay_payment_id text unique,
  paid_at timestamptz,
  status text not null default 'Awaiting Payment'
    check (status in (
      'Awaiting Payment','Paid','Queued',
      'Printing','Completed','Failed','Cancelled'
    )),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Uploaded document information
create table if not exists public.qr_print_files (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references public.qr_print_orders(order_id)
    on delete cascade,
  storage_path text unique not null,
  original_file_name text not null,
  mime_type text not null
    check (mime_type in ('application/pdf','image/jpeg','image/png')),
  file_size bigint not null check (file_size > 0),
  created_at timestamptz not null default now()
);

-- Automatic print queue
create table if not exists public.qr_print_queue (
  id uuid primary key default gen_random_uuid(),
  order_id text unique not null references public.qr_print_orders(order_id),
  printer_target text not null
    check (printer_target in ('brother','epson')),
  status text not null default 'Queued'
    check (status in ('Queued','Printing','Completed','Failed')),
  attempts integer not null default 0,
  error_message text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- Razorpay webhook event records
create table if not exists public.qr_print_payment_events (
  id uuid primary key default gen_random_uuid(),
  razorpay_event_id text unique not null,
  order_id text not null references public.qr_print_orders(order_id),
  event_type text not null,
  created_at timestamptz not null default now()
);

-- Private database access
alter table public.qr_print_orders enable row level security;
alter table public.qr_print_files enable row level security;
alter table public.qr_print_queue enable row level security;
alter table public.qr_print_payment_events enable row level security;

revoke all on public.qr_print_orders from anon, authenticated;
revoke all on public.qr_print_files from anon, authenticated;
revoke all on public.qr_print_queue from anon, authenticated;
revoke all on public.qr_print_payment_events from anon, authenticated;

-- Private document storage
insert into storage.buckets (
  id, name, public, file_size_limit, allowed_mime_types
)
values (
  'qr-print-files',
  'qr-print-files',
  false,
  20971520,
  array['application/pdf','image/jpeg','image/png']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 20971520,
  allowed_mime_types = excluded.allowed_mime_types;

create index if not exists qr_print_queue_status_idx
on public.qr_print_queue(status, created_at);

create index if not exists qr_print_orders_payment_idx
on public.qr_print_orders(payment_status, created_at);
