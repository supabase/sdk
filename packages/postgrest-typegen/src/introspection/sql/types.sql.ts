/**
 * Every type of every schema, including the row types of tables and views
 * and the array types, since a column of any schema may use them.
 */
export const TYPES_SQL = /* SQL */ `
with recursive domain_bases as (
  select
    t.oid as domain_id,
    t.typbasetype as base_id
  from
    pg_type t
  where
    t.typtype = 'd'
  union all
  select
    d.domain_id,
    b.typbasetype
  from
    domain_bases d
    join pg_type b on b.oid = d.base_id
  where
    b.typtype = 'd'
),
domain_base_types as (
  select
    d.domain_id,
    d.base_id
  from
    domain_bases d
    join pg_type b on b.oid = d.base_id
  where
    b.typtype <> 'd'
),
array_base_types as (
  select
    a.oid as array_id,
    case
      when b.typsubscript = 'array_subscript_handler'::regproc then b.oid
      else nullif(b.typarray, 0)
    end as base_id
  from
    pg_type a
    join domain_base_types d on d.domain_id = a.typelem
    join pg_type b on b.oid = d.base_id
  where
    a.typtype <> 'd'
)
select
  t.oid::int8 as id,
  t.typname as name,
  n.nspname as schema,
  format_type (t.oid, null) as format,
  coalesce(t_enums.enums, '[]') as enums,
  coalesce(t_attributes.attributes, '[]') as attributes,
  obj_description (t.oid, 'pg_type') as comment,
  nullif(t.typrelid::int8, 0) as type_relation_id,
  coalesce(
    domain_array_base.base_id,
    domain_base.base_id,
    array_base.base_id
  )::int8 as base_type_id
from
  pg_type t
  left join pg_namespace n on n.oid = t.typnamespace
  left join domain_base_types domain_base on domain_base.domain_id = t.oid
  left join array_base_types domain_array_base on domain_array_base.array_id = domain_base.base_id
  left join array_base_types array_base on array_base.array_id = t.oid
  left join (
    select
      enumtypid,
      jsonb_agg(enumlabel order by enumsortorder) as enums
    from
      pg_enum
    group by
      enumtypid
  ) as t_enums on t_enums.enumtypid = t.oid
  left join (
    select
      oid,
      jsonb_agg(
        jsonb_build_object('name', a.attname, 'type_id', a.atttypid::int8)
        order by a.attnum asc
      ) as attributes
    from
      pg_class c
      join pg_attribute a on a.attrelid = c.oid
    where
      c.relkind = 'c' and not a.attisdropped
    group by
      c.oid
  ) as t_attributes on t_attributes.oid = t.typrelid
  where
      (
        t.typrelid = 0
        or (
          select
            c.relkind in ('c', 'r', 'v', 'm', 'p', 'f')
          from
            pg_class c
          where
            c.oid = t.typrelid
        )
      )
`;
