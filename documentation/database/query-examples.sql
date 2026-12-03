-- Read-only query examples for the current Neo schema.
-- Each quantity is aggregated before joining, avoiding duplicate-count multiplication.

-- 1. Outstanding quantities by student and borrowed item (historical name snapshots).
WITH returned AS (
  SELECT item_id, SUM(quantity) AS returned_qty FROM returns GROUP BY item_id
)
SELECT l.id AS loan_id, l.student_no, l.member_name, li.id AS item_id,
       li.tool_name, li.quantity AS borrowed_qty,
       COALESCE(r.returned_qty,0) AS returned_qty,
       li.quantity-COALESCE(r.returned_qty,0) AS outstanding_qty
FROM loans l JOIN loan_items li ON li.loan_id=l.id
LEFT JOIN returned r ON r.item_id=li.id
WHERE li.quantity-COALESCE(r.returned_qty,0)>0;

-- 2. Available stock. Manual/legacy items with NULL tool_id are not stock-controlled.
WITH returned AS (
  SELECT item_id, SUM(quantity) AS qty FROM returns GROUP BY item_id
), outstanding AS (
  SELECT li.tool_id, SUM(li.quantity-COALESCE(r.qty,0)) AS qty
  FROM loan_items li LEFT JOIN returned r ON r.item_id=li.id
  WHERE li.tool_id IS NOT NULL GROUP BY li.tool_id
)
SELECT t.id,t.name,t.total,COALESCE(o.qty,0) AS borrowed_qty,
       t.total-COALESCE(o.qty,0) AS available_qty
FROM tools t LEFT JOIN outstanding o ON o.tool_id=t.id;

-- 3. Active student-card mappings; actual UID validation is implemented by normalizeUid.
SELECT c.uid,m.id AS member_id,m.student_no,m.name,c.bound_at
FROM cards c JOIN members m ON m.id=c.member_id
WHERE c.active=1 AND m.enabled=1;

-- 4. Integrity checks: each query should return no rows for valid data.
PRAGMA foreign_key_check;
SELECT li.id FROM loan_items li
WHERE (SELECT COALESCE(SUM(r.quantity),0) FROM returns r WHERE r.item_id=li.id)>li.quantity;
