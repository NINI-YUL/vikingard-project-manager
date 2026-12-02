-- Only explicit records from the authenticated source import may be removed.
CREATE FUNCTION forget_discarded_feedback(p_source_id uuid, p_record_ids text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE
 record_ids uuid[]; revision_ids uuid[]; validation_ids uuid[];
 issue_ids bigint[]; audit_ids bigint[]; work_ids uuid[]; source_corp text;
BEGIN
 IF cardinality(p_record_ids)>10000 THEN RAISE EXCEPTION 'discard scope too large'; END IF;
 PERFORM pg_advisory_xact_lock(184112,6);
 SELECT p.corp_id INTO source_corp FROM feedback_sources s JOIN source_projects p ON p.id=s.source_project_id WHERE s.id=p_source_id;
 IF source_corp IS NULL THEN RAISE EXCEPTION 'feedback source unavailable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('anomalies:'||source_corp,0));
 SELECT COALESCE(array_agg(id),ARRAY[]::uuid[]),COALESCE(array_agg(DISTINCT work_item_id) FILTER(WHERE work_item_id IS NOT NULL),ARRAY[]::uuid[])
 INTO record_ids,work_ids FROM feedback_records WHERE source_id=p_source_id AND source_record_id=ANY(p_record_ids);
 IF cardinality(record_ids)=0 THEN RETURN; END IF;
 SELECT COALESCE(array_agg(id),ARRAY[]::uuid[]) INTO revision_ids FROM feedback_revisions WHERE record_id=ANY(record_ids);
 SELECT COALESCE(array_agg(id),ARRAY[]::uuid[]) INTO validation_ids FROM feedback_validations WHERE revision_id=ANY(revision_ids);
 SELECT COALESCE(array_agg(id),ARRAY[]::bigint[]) INTO audit_ids FROM audit_events
 WHERE action='feedback.review.approved' AND after_value->>'validationId'=ANY(validation_ids::text[]);
 SELECT COALESCE(array_agg(id),ARRAY[]::bigint[]) INTO issue_ids FROM anomaly_issues WHERE corp_id=source_corp AND
 (issue_key=ANY(ARRAY(SELECT 'feedback:'||unnest(record_ids)::text)) OR issue_key=ANY(ARRAY(SELECT 'feedback-current:'||unnest(work_ids)::text)));
 DELETE FROM anomaly_events WHERE issue_id=ANY(issue_ids) OR event_key=ANY(ARRAY(SELECT 'audit:'||unnest(audit_ids)::text));
 DELETE FROM anomaly_issues WHERE id=ANY(issue_ids);
 DELETE FROM audit_events WHERE id=ANY(audit_ids);
 UPDATE current_feedback SET history_id=NULL,state='unknown',reasons='["尚无通过当前资格校验的有效反馈"]'::jsonb,checked_at=clock_timestamp()
 WHERE history_id IN(SELECT id FROM valid_feedback_history WHERE revision_id=ANY(revision_ids));
 DELETE FROM feedback_reviews WHERE validation_id=ANY(validation_ids);
 DELETE FROM valid_feedback_history WHERE revision_id=ANY(revision_ids);
 UPDATE feedback_records SET latest_revision_id=NULL,current_validation_id=NULL WHERE id=ANY(record_ids);
 DELETE FROM feedback_validations WHERE id=ANY(validation_ids);
 DELETE FROM feedback_revisions WHERE id=ANY(revision_ids);
 DELETE FROM feedback_records WHERE id=ANY(record_ids);
END;
$$;
-- Pin the owning schema and put temporary objects last for SECURITY DEFINER.
DO $migration$
BEGIN
 EXECUTE format('ALTER FUNCTION %I.forget_discarded_feedback(uuid,text[]) SET search_path = %I, pg_temp',current_schema(),current_schema());
END;
$migration$;
REVOKE ALL ON FUNCTION forget_discarded_feedback(uuid,text[]) FROM PUBLIC;
