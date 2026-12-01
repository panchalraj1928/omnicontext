# --- S3 Bucket for Direct Client Uploads ---
resource "random_id" "bucket_suffix" {
  byte_length = 4
}

resource "aws_s3_bucket" "documents" {
  bucket        = "omnicontext-documents-${var.environment}-${random_id.bucket_suffix.hex}"
  force_destroy = false

  tags = {
    Name = "omnicontext-document-storage"
  }
}

resource "aws_s3_bucket_versioning" "documents" {
  bucket = aws_s3_bucket.documents.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "documents" {
  bucket = aws_s3_bucket.documents.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "documents" {
  bucket = aws_s3_bucket.documents.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# CORS configuration allowing client browser direct uploads via presigned PUT URLs
resource "aws_s3_bucket_cors_configuration" "documents" {
  bucket = aws_s3_bucket.documents.id

  cors_rule {
    allowed_headers = ["*"]
    allowed_methods = ["PUT", "POST", "GET", "HEAD"]
    allowed_origins = ["*"] # In production, restrict to custom web domain
    expose_headers  = ["ETag"]
    max_age_seconds = 3600
  }
}

# --- SQS Ingestion Queue with Dead Letter Queue (DLQ) ---
resource "aws_sqs_queue" "ingestion_dlq" {
  name                      = "omnicontext-ingestion-dlq-${var.environment}"
  message_retention_seconds = 1209600 # 14 days
  sqs_managed_sse_enabled   = true

  tags = {
    Name = "omnicontext-sqs-dlq"
  }
}

resource "aws_sqs_queue" "ingestion" {
  name                       = "omnicontext-document-ingestion-queue-${var.environment}"
  visibility_timeout_seconds = 300 # 5 minutes matching max parsing window
  message_retention_seconds  = 345600 # 4 days
  sqs_managed_sse_enabled    = true

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.ingestion_dlq.arn
    maxReceiveCount     = 3
  })

  tags = {
    Name = "omnicontext-sqs-ingestion"
  }
}
