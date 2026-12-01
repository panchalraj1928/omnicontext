output "alb_dns_name" {
  description = "Public Application Load Balancer DNS name for OmniContext Web"
  value       = aws_lb.web.dns_name
}

output "rds_postgres_endpoint" {
  description = "PostgreSQL pgvector RDS cluster endpoint"
  value       = aws_db_instance.postgres.endpoint
}

output "elasticache_redis_endpoint" {
  description = "ElastiCache Redis semantic cache primary endpoint"
  value       = aws_elasticache_replication_group.redis.primary_endpoint_address
}

output "s3_document_bucket" {
  description = "Amazon S3 bucket name for client direct document uploads"
  value       = aws_s3_bucket.documents.id
}

output "sqs_ingestion_queue_url" {
  description = "Amazon SQS document ingestion queue URL"
  value       = aws_sqs_queue.ingestion.url
}
