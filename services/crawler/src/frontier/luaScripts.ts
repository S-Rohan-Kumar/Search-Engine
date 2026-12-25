export const DISCOVER_URL_LUA = `
local dedupKey = KEYS[1]
local pendingKey = KEYS[2]
local metaKey = KEYS[3]
local seqKey = KEYS[4]

local url = ARGV[1]
local domain = ARGV[2]
local depth = tonumber(ARGV[3])
local priority = tonumber(ARGV[4])
local maxRetries = tonumber(ARGV[5])
local discoveredFrom = ARGV[6]
local nowMs = tonumber(ARGV[7])

local added = redis.call('SADD', dedupKey, url)
if added == 0 then
  return 'DUPLICATE'
end

local seq = redis.call('INCR', seqKey)
local score = priority + (seq * 1e-9)

local meta = {
  url = url,
  domain = domain,
  depth = depth,
  priority = priority,
  status = 'PENDING',
  retryCount = 0,
  maxRetries = maxRetries,
  discoveredFrom = discoveredFrom ~= '' and discoveredFrom or cjson.null,
  workerId = cjson.null,
  leaseToken = cjson.null,
  leaseExpiresAt = cjson.null,
  lastError = cjson.null,
  createdAt = nowMs,
  updatedAt = nowMs
}

redis.call('ZADD', pendingKey, score, url)
redis.call('HSET', metaKey, url, cjson.encode(meta))
return 'ADDED'
`;

export const CLAIM_NEXT_URL_LUA = `
local pendingKey = KEYS[1]
local processingKey = KEYS[2]
local retryKey = KEYS[3]
local domainKey = KEYS[4]
local domainInflightKey = KEYS[5]
local metaKey = KEYS[6]
local seqKey = KEYS[7]

local workerId = ARGV[1]
local leaseToken = ARGV[2]
local nowMs = tonumber(ARGV[3])
local leaseDurationMs = tonumber(ARGV[4])
local domainDelayMs = tonumber(ARGV[5])
local maxConcurrencyPerDomain = tonumber(ARGV[6])

local readyRetries = redis.call('ZRANGEBYSCORE', retryKey, '-inf', nowMs, 'LIMIT', 0, 100)
for _, retryUrl in ipairs(readyRetries) do
  redis.call('ZREM', retryKey, retryUrl)
  local rawRetryMeta = redis.call('HGET', metaKey, retryUrl)
  if rawRetryMeta then
    local retryMeta = cjson.decode(rawRetryMeta)
    retryMeta.status = 'PENDING'
    retryMeta.updatedAt = nowMs
    local seq = redis.call('INCR', seqKey)
    local score = retryMeta.priority + (seq * 1e-9)
    redis.call('ZADD', pendingKey, score, retryUrl)
    redis.call('HSET', metaKey, retryUrl, cjson.encode(retryMeta))
  end
end

local batchSize = 50
local offset = 0
local maxScan = 1000

while offset < maxScan do
  local candidates = redis.call('ZRANGE', pendingKey, offset, offset + batchSize - 1)
  if #candidates == 0 then
    break
  end

  for _, url in ipairs(candidates) do
    local rawMeta = redis.call('HGET', metaKey, url)
    if rawMeta then
      local meta = cjson.decode(rawMeta)
      local nextAllowed = redis.call('ZSCORE', domainKey, meta.domain)
      local delayOk = not nextAllowed or tonumber(nextAllowed) <= nowMs
      local currentInflight = tonumber(redis.call('HGET', domainInflightKey, meta.domain) or '0')
      local concurrencyOk = maxConcurrencyPerDomain <= 0 or currentInflight < maxConcurrencyPerDomain

      if delayOk and concurrencyOk then
        local leaseExpiresAt = nowMs + leaseDurationMs
        redis.call('ZREM', pendingKey, url)
        redis.call('ZADD', processingKey, leaseExpiresAt, url)
        redis.call('HINCRBY', domainInflightKey, meta.domain, 1)
        if domainDelayMs > 0 then
          redis.call('ZADD', domainKey, nowMs + domainDelayMs, meta.domain)
        end

        meta.status = 'PROCESSING'
        meta.workerId = workerId
        meta.leaseToken = leaseToken
        meta.leaseExpiresAt = leaseExpiresAt
        meta.updatedAt = nowMs

        local encoded = cjson.encode(meta)
        redis.call('HSET', metaKey, url, encoded)
        return encoded
      end
    end
  end

  offset = offset + batchSize
end

return nil
`;

export const RENEW_LEASE_LUA = `
local processingKey = KEYS[1]
local metaKey = KEYS[2]

local url = ARGV[1]
local leaseToken = ARGV[2]
local nowMs = tonumber(ARGV[3])
local leaseDurationMs = tonumber(ARGV[4])

local rawMeta = redis.call('HGET', metaKey, url)
if not rawMeta then
  return 0
end

local meta = cjson.decode(rawMeta)
if meta.status ~= 'PROCESSING' or meta.leaseToken ~= leaseToken then
  return 0
end

local inProcessing = redis.call('ZSCORE', processingKey, url)
if not inProcessing then
  return 0
end

local newExpiry = nowMs + leaseDurationMs
redis.call('ZADD', processingKey, newExpiry, url)
meta.leaseExpiresAt = newExpiry
meta.updatedAt = nowMs
redis.call('HSET', metaKey, url, cjson.encode(meta))
return 1
`;

export const COMPLETE_URL_LUA = `
local processingKey = KEYS[1]
local completedKey = KEYS[2]
local domainInflightKey = KEYS[3]
local metaKey = KEYS[4]

local url = ARGV[1]
local leaseToken = ARGV[2]
local nowMs = tonumber(ARGV[3])

local rawMeta = redis.call('HGET', metaKey, url)
if not rawMeta then
  return 0
end

local meta = cjson.decode(rawMeta)
if meta.status ~= 'PROCESSING' or meta.leaseToken ~= leaseToken then
  return 0
end

redis.call('ZREM', processingKey, url)
redis.call('SADD', completedKey, url)

local remaining = redis.call('HINCRBY', domainInflightKey, meta.domain, -1)
if remaining <= 0 then
  redis.call('HDEL', domainInflightKey, meta.domain)
end

meta.status = 'COMPLETED'
meta.workerId = cjson.null
meta.leaseToken = cjson.null
meta.leaseExpiresAt = cjson.null
meta.updatedAt = nowMs

redis.call('HSET', metaKey, url, cjson.encode(meta))
return 1
`;

export const FAIL_URL_LUA = `
local processingKey = KEYS[1]
local retryKey = KEYS[2]
local failedKey = KEYS[3]
local dlqKey = KEYS[4]
local domainInflightKey = KEYS[5]
local metaKey = KEYS[6]

local url = ARGV[1]
local leaseToken = ARGV[2]
local errorMsg = ARGV[3]
local nowMs = tonumber(ARGV[4])
local backoffMs = tonumber(ARGV[5])

local rawMeta = redis.call('HGET', metaKey, url)
if not rawMeta then
  return 'NOT_FOUND'
end

local meta = cjson.decode(rawMeta)
if meta.status ~= 'PROCESSING' or meta.leaseToken ~= leaseToken then
  return 'STALE_LEASE'
end

redis.call('ZREM', processingKey, url)

local remaining = redis.call('HINCRBY', domainInflightKey, meta.domain, -1)
if remaining <= 0 then
  redis.call('HDEL', domainInflightKey, meta.domain)
end

meta.retryCount = meta.retryCount + 1
meta.lastError = errorMsg
meta.workerId = cjson.null
meta.leaseToken = cjson.null
meta.leaseExpiresAt = cjson.null
meta.updatedAt = nowMs

if meta.retryCount <= meta.maxRetries then
  meta.status = 'RETRY_WAIT'
  redis.call('ZADD', retryKey, nowMs + backoffMs, url)
  redis.call('HSET', metaKey, url, cjson.encode(meta))
  return 'RETRY_WAIT'
else
  meta.status = 'FAILED'
  redis.call('SADD', failedKey, url)
  redis.call('HSET', dlqKey, url, cjson.encode({
    url = url,
    domain = meta.domain,
    retryCount = meta.retryCount,
    lastError = errorMsg,
    failedAt = nowMs
  }))
  redis.call('HSET', metaKey, url, cjson.encode(meta))
  return 'FAILED'
end
`;

export const RECOVER_EXPIRED_LEASES_LUA = `
local processingKey = KEYS[1]
local pendingKey = KEYS[2]
local failedKey = KEYS[3]
local dlqKey = KEYS[4]
local domainInflightKey = KEYS[5]
local metaKey = KEYS[6]
local seqKey = KEYS[7]

local nowMs = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])

local expired = redis.call('ZRANGEBYSCORE', processingKey, '-inf', nowMs, 'LIMIT', 0, limit)
local results = {}

for _, url in ipairs(expired) do
  redis.call('ZREM', processingKey, url)
  local rawMeta = redis.call('HGET', metaKey, url)
  if rawMeta then
    local meta = cjson.decode(rawMeta)
    local remaining = redis.call('HINCRBY', domainInflightKey, meta.domain, -1)
    if remaining <= 0 then
      redis.call('HDEL', domainInflightKey, meta.domain)
    end

    meta.retryCount = meta.retryCount + 1
    meta.lastError = 'Lease expired'
    meta.workerId = cjson.null
    meta.leaseToken = cjson.null
    meta.leaseExpiresAt = cjson.null
    meta.updatedAt = nowMs

    if meta.retryCount <= meta.maxRetries then
      meta.status = 'PENDING'
      local seq = redis.call('INCR', seqKey)
      local score = meta.priority + (seq * 1e-9)
      redis.call('ZADD', pendingKey, score, url)
      redis.call('HSET', metaKey, url, cjson.encode(meta))
      table.insert(results, { url = url, status = 'PENDING', retryCount = meta.retryCount })
    else
      meta.status = 'FAILED'
      redis.call('SADD', failedKey, url)
      redis.call('HSET', dlqKey, url, cjson.encode({
        url = url,
        domain = meta.domain,
        retryCount = meta.retryCount,
        lastError = 'Lease expired',
        failedAt = nowMs
      }))
      redis.call('HSET', metaKey, url, cjson.encode(meta))
      table.insert(results, { url = url, status = 'FAILED', retryCount = meta.retryCount })
    end
  end
end

return cjson.encode(results)
`;
