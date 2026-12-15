# ER diagram

Key columns only; see [SCHEMA.md](SCHEMA.md) for every field. `PK` primary key, `FK` foreign key,
`UK` unique. Links between project rows are composite FKs on `(project_id, x_id)`.

```mermaid
erDiagram
    person ||--o{ project_member : "works on"
    project ||--o{ project_member : has
    client |o--o{ project : commissions
    project ||--o{ project_stage : plans
    stage ||--o{ project_stage : ""

    trade ||--o{ vendor_trade : ""
    vendor ||--o{ vendor_trade : "works in"
    vendor ||--o{ vendor_brand : ""
    brand ||--o{ vendor_brand : ""
    brand ||--o{ product : makes
    trade |o--o{ product : ""

    project ||--o{ space : has
    project ||--o{ site_visit : has
    site_visit ||--o{ measurement : records
    space |o--o{ measurement : ""
    site_visit ||--o{ observation : records
    space |o--o{ observation : ""
    observation ||--o{ observation_file : ""
    file ||--o{ observation_file : ""
    project ||--o{ file : stores

    project ||--o{ drawing : has
    drawing ||--o{ drawing_revision : "issued as"
    file |o--o{ drawing_revision : ""

    project ||--o{ boq_item : has
    space |o--o{ boq_item : ""
    trade ||--o{ boq_item : ""
    product |o--o{ boq_item : ""

    task_template_set ||--o{ task_template : contains
    task_template ||--o{ task_template_dependency : "needs"
    project ||--o{ task : has
    task_template |o--o{ task : "copied from"
    trade |o--o{ task : ""
    stage |o--o{ task : ""
    project_member |o--o{ task : owns
    task ||--o{ task_dependency : "needs"
    task ||--o{ task_participant : ""
    project_member |o--o{ task_participant : ""
    vendor |o--o{ task_participant : ""
    task |o--o{ observation : fixes

    project ||--o{ approval : has
    task |o--o{ approval : ""
    drawing_revision |o--o{ approval : ""
    project ||--o{ message : thread
    task |o--o{ message : ""
    drawing |o--o{ message : ""
    person ||--o{ notification : receives
    task |o--o{ notification : ""

    intake_batch |o--o{ measurement : "imported"
    intake_batch |o--o{ observation : "imported"
    intake_batch |o--o{ space : "imported"
    intake_batch |o--o{ vendor : "imported"
    project |o--o{ activity_log : ""

    person {
        bigint id PK
        text full_name
        text role
    }
    client {
        bigint id PK
        text name
        text client_type
    }
    trade {
        bigint id PK
        text code UK
    }
    stage {
        bigint id PK
        text code UK
        int sort_order
    }
    brand {
        bigint id PK
        text name UK
    }
    product {
        bigint id PK
        bigint brand_id FK
        text model_number
        jsonb specs
    }
    vendor {
        bigint id PK
        text name
    }
    vendor_trade {
        bigint vendor_id PK
        bigint trade_id PK
        bool does_design
        bool does_supply
        bool does_install
        bool does_maintain
    }
    vendor_brand {
        bigint vendor_id PK
        bigint brand_id PK
        text relationship PK
    }
    project {
        bigint id PK
        text code UK
        text status
    }
    project_member {
        bigint project_id PK
        bigint person_id PK
        text project_role
    }
    project_stage {
        bigint project_id PK
        bigint stage_id PK
        date planned_start
        date actual_end
    }
    space {
        bigint id PK
        bigint project_id FK
        int length_mm
        int width_mm
        numeric area_sqft "generated"
    }
    site_visit {
        bigint id PK
        bigint project_id FK
        date visit_date
    }
    measurement {
        bigint id PK
        bigint site_visit_id FK
        bigint space_id FK
        int value_mm
        text raw_text
        text source
    }
    observation {
        bigint id PK
        text category
        text severity
        text action_needed
    }
    file {
        bigint id PK
        text storage_key UK
        text sha256
        text preview_status
    }
    observation_file {
        bigint observation_id PK
        bigint file_id PK
    }
    drawing {
        bigint id PK
        text number
        text discipline
    }
    drawing_revision {
        bigint id PK
        bigint drawing_id FK
        text revision_code
        text status
    }
    boq_item {
        bigint id PK
        numeric qty
        numeric rate
        numeric amount "generated"
    }
    task_template_set {
        text code PK
    }
    task_template {
        bigint id PK
        text template_set FK
        int step_no
    }
    task_template_dependency {
        bigint task_template_id PK
        bigint depends_on_template_id PK
    }
    task {
        bigint id PK
        bigint project_id FK
        int task_no
        text status
        bigint owner_person_id FK
    }
    task_dependency {
        bigint task_id PK
        bigint depends_on_task_id PK
    }
    task_participant {
        bigint id PK
        text role
        bigint person_id FK
        bigint vendor_id FK
    }
    approval {
        bigint id PK
        text approver_kind
        text status
    }
    message {
        bigint id PK
        text channel
        text sender_kind
    }
    notification {
        bigint id PK
        bigint person_id FK
        text kind
        timestamptz read_at
    }
    intake_batch {
        bigint id PK
        text method
        text status
        text raw_text
        jsonb parsed
    }
    activity_log {
        bigint id PK
        text entity_type
        bigint entity_id
        jsonb old_value
        jsonb new_value
    }
```
