variable "aws_region" {
  type        = string
  description = "AWS deployment region"
  default     = "ap-south-1"
}

variable "environment" {
  type        = string
  description = "Deployment stage environment"
  default     = "production"
}

variable "vpc_cidr" {
  type        = string
  description = "CIDR block for VPC"
  default     = "10.0.0.0/16"
}

variable "web_container_image" {
  type        = string
  description = "ECR image URI for Next.js web application"
  default     = "123456789012.dkr.ecr.ap-south-1.amazonaws.com/omnicontext-web:latest"
}

variable "worker_container_image" {
  type        = string
  description = "ECR image URI for background SQS ingestion worker"
  default     = "123456789012.dkr.ecr.ap-south-1.amazonaws.com/omnicontext-worker:latest"
}

variable "db_instance_class" {
  type        = string
  description = "RDS PostgreSQL instance class"
  default     = "db.r6g.large"
}

variable "redis_node_type" {
  type        = string
  description = "ElastiCache Redis node type"
  default     = "cache.r6g.large"
}
