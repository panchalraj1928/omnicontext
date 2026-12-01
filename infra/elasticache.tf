# --- AWS ElastiCache for Redis (Semantic Vector Cache) ---
resource "aws_elasticache_subnet_group" "redis" {
  name       = "omnicontext-redis-subnet-group-${var.environment}"
  subnet_ids = aws_subnet.private[*].id

  tags = {
    Name = "omnicontext-redis-subnet-group"
  }
}

resource "aws_security_group" "redis" {
  name        = "omnicontext-redis-sg-${var.environment}"
  description = "Controls Redis semantic cache traffic from ECS tasks"
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "Redis port from ECS tasks"
    from_port       = 6379
    to_port         = 6379
    protocol        = "tcp"
    security_groups = [aws_security_group.ecs_tasks.id]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name = "omnicontext-redis-sg"
  }
}

resource "aws_elasticache_parameter_group" "redis7" {
  name   = "omnicontext-redis7-cache-${var.environment}"
  family = "redis7"

  parameter {
    name  = "maxmemory-policy"
    value = "volatile-lru"
  }

  parameter {
    name  = "notify-keyspace-events"
    value = "Ex"
  }
}

resource "aws_elasticache_replication_group" "redis" {
  replication_group_id = "omnicontext-cache-${var.environment}"
  description          = "High-throughput Redis Semantic Cache cluster for OmniContext RAG"
  node_type            = var.redis_node_type
  num_cache_clusters   = 2
  port                 = 6379

  subnet_group_name    = aws_elasticache_subnet_group.redis.name
  security_group_ids   = [aws_security_group.redis.id]
  parameter_group_name = aws_elasticache_parameter_group.redis7.name

  automatic_failover_enabled = true
  multi_az_enabled           = true
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true

  tags = {
    Name = "omnicontext-redis-semantic-cache"
  }
}
