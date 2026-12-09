// Read-only bounded GraphQL observations for the bootstrap receipt producer.
const PAGE=100;
const validId=x=>typeof x==='string'&&x.trim().length>0;
const positive=x=>Number.isSafeInteger(x)&&x>0;
export async function collectConnection(read,{limit=100,maxPages=Math.max(1,Math.ceil(limit/PAGE)),keyOf=n=>n?.id}={}){
  if(typeof read!=='function'||typeof keyOf!=='function'||!positive(limit)||!positive(maxPages)||limit>10000||maxPages>100)throw Error('invalid pagination bounds');
  let after=null,total=null;
  const nodes=[],ids=new Set(),cursors=new Set();
  for(let page=0;page<maxPages;page++){
    const c=await read(after);
    if(!c||!Array.isArray(c.nodes)||c.nodes.length>PAGE||!Number.isSafeInteger(c.totalCount)||c.totalCount<0||c.totalCount>limit||typeof c.pageInfo?.hasNextPage!=='boolean')throw Error('invalid connection');
    if(total!==null&&total!==c.totalCount)throw Error('connection count changed');
    total=c.totalCount;
    for(const n of c.nodes){
      const key=keyOf(n);
      if(!validId(key)||ids.has(key))throw Error('duplicate or missing node identity');
      ids.add(key);nodes.push(n);
    }
    if(nodes.length>total||nodes.length>limit)throw Error('connection exceeds declared total');
    if(!c.pageInfo.hasNextPage){
      if(nodes.length!==total)throw Error('incomplete connection');
      return {nodes,totalCount:total,pageInfo:{hasNextPage:false}};
    }
    const cursor=c.pageInfo.endCursor;
    if(!c.nodes.length||nodes.length>=total||!validId(cursor)||cursors.has(cursor))throw Error('invalid pagination progress');
    cursors.add(cursor);after=cursor;
  }
  throw Error('pagination budget exceeded');
}

const issuesQuery = 'query BootstrapIssues($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){id issues(first:100,after:$after,states:OPEN,orderBy:{field:CREATED_AT,direction:ASC}){totalCount nodes{id number title body state} pageInfo{hasNextPage endCursor}}}}';
const fieldSelection = 'nodes{__typename ... on ProjectV2Field{id name} ... on ProjectV2SingleSelectField{id name options{id name}} ... on ProjectV2IterationField{id name}}';
const projectQueries = Object.freeze({
  repositories: 'query BootstrapRepos($id:ID!,$after:String){node(id:$id){... on ProjectV2{id repositories(first:100,after:$after){totalCount nodes{id nameWithOwner} pageInfo{hasNextPage endCursor}}}}}',
  views: 'query BootstrapViews($id:ID!,$after:String){node(id:$id){... on ProjectV2{id views(first:100,after:$after){totalCount nodes{id name layout} pageInfo{hasNextPage endCursor}}}}}',
  fields: 'query BootstrapFields($id:ID!,$after:String){node(id:$id){... on ProjectV2{id fields(first:100,after:$after){totalCount '+fieldSelection+' pageInfo{hasNextPage endCursor}}}}}',
  items: 'query BootstrapItems($id:ID!,$after:String){node(id:$id){... on ProjectV2{id items(first:100,after:$after){totalCount nodes{id isArchived content{__typename ... on Issue{id} ... on PullRequest{id}}} pageInfo{hasNextPage endCursor}}}}}'
});
const valuesQuery='query BootstrapValues($id:ID!,$after:String){node(id:$id){... on ProjectV2Item{id isArchived project{id} content{__typename ... on Issue{id}} fieldValues(first:100,after:$after){totalCount edges{cursor node{__typename ... on ProjectV2ItemFieldSingleSelectValue{id optionId field{... on ProjectV2SingleSelectField{id}}}}} pageInfo{hasNextPage endCursor}}}}}';

const issueItemsQuery='query FastIssueItems($id:ID!,$after:String){node(id:$id){... on Issue{id repository{id} projectItems(first:100,after:$after,includeArchived:true){totalCount nodes{id isArchived project{id} content{__typename ... on Issue{id}}} pageInfo{hasNextPage endCursor}}}}}';
const compactSchemaQuery='query FastProjectSchema($id:ID!){node(id:$id){... on ProjectV2{id repositories(first:100){totalCount nodes{id nameWithOwner} pageInfo{hasNextPage endCursor}} views(first:100){totalCount nodes{id name layout} pageInfo{hasNextPage endCursor}} fields(first:100){totalCount '+fieldSelection+' pageInfo{hasNextPage endCursor}}}}}';

// Exact documents, not arbitrary caller-provided GraphQL text.
export const BOOTSTRAP_READ_QUERIES=Object.freeze([issuesQuery,...Object.values(projectQueries),valuesQuery]);

export function createBootstrapGraphqlReader({graphql,owner,name,repositoryNodeId,projectId}={}){
  if(typeof graphql!=='function'||![owner,name,repositoryNodeId,projectId].every(validId))throw Error('invalid readback identity');
  async function projectConnection(key,limit){
    return collectConnection(async after=>{
      const result=await graphql(projectQueries[key],{id:projectId,after});
      if(result?.node?.id!==projectId)throw Error('project identity mismatch');
      return result.node[key];
    },{limit});
  }
  async function readItemValues(item){
    const fieldValues=await collectConnection(async after=>{
          const result=await graphql(valuesQuery,{id:item.id,after});
          const n=result?.node;
          if(n?.id!==item.id||n.isArchived!==false||n.project?.id!==projectId||n.content?.id!==item.content.id||n.content?.__typename!=='Issue')throw Error('item identity changed');
          const c=n.fieldValues;
          if(!Array.isArray(c?.edges))throw Error('missing field value edges');
          // Unrelated union members need not expose an ID. The provider edge
          // cursor proves traversal, while single-select values retain real IDs.
          return {...c,nodes:c.edges.map(e=>{
            if(!validId(e?.cursor)||!validId(e?.node?.__typename))throw Error('invalid field value edge');
            if(e.node.__typename==='ProjectV2ItemFieldSingleSelectValue'&&(!validId(e.node.id)||!validId(e.node.field?.id)||!validId(e.node.optionId)))throw Error('invalid single-select readback');
            return {cursor:e.cursor,value:e.node};
          })};
        },{limit:100,keyOf:n=>n.cursor});
        fieldValues.nodes=fieldValues.nodes.map(n=>n.value);
    return {...item,fieldValues};
  }
  return Object.freeze({
    async readOpenIssues(){
      return collectConnection(async after=>{
        const result=await graphql(issuesQuery,{owner,name,after});
        if(result?.repository?.id!==repositoryNodeId)throw Error('repository identity mismatch');
        return result.repository.issues;
      },{limit:2000});
    },
    async readProject(){
      // The producer currently accepts at most 100 fields, views, and links.
      // Refuse a larger schema rather than claim incomplete evidence.
      const repositories=await projectConnection('repositories',100);
      const views=await projectConnection('views',100);
      const fields=await projectConnection('fields',100);
      return {id:projectId,repositories,views,fields};
    },
    async readCompactProject(){
      const result=await graphql(compactSchemaQuery,{id:projectId});
      const p=result?.node;
      if(p?.id!==projectId)throw Error('project identity mismatch');
      // Same completeness and uniqueness checks as the original three reads.
      const repositories=await collectConnection(async()=>p.repositories,{limit:100});
      const views=await collectConnection(async()=>p.views,{limit:100});
      const fields=await collectConnection(async()=>p.fields,{limit:100});
      return {id:projectId,repositories,views,fields};
    },
    async readTargetItem(expectedIds){
      if(!Array.isArray(expectedIds)||expectedIds.length!==1||!validId(expectedIds[0]))throw Error('one target issue required');
      const issueId=expectedIds[0];
      const related=await collectConnection(async after=>{
        const result=await graphql(issueItemsQuery,{id:issueId,after});
        const issue=result?.node;
        if(issue?.id!==issueId||issue.repository?.id!==repositoryNodeId)throw Error('issue identity mismatch');
        return issue.projectItems;
      },{limit:100});
      // Include archived entries so duplicate or archived memberships never
      // become a false positive. Missing project identity is ambiguous.
      if(related.nodes.some(n=>!validId(n.project?.id)||typeof n.isArchived!=='boolean'||n.content?.id!==issueId||n.content?.__typename!=='Issue'))throw Error('invalid membership identity');
      const matches=related.nodes.filter(n=>n.project.id===projectId);
      if(matches.length!==1||matches[0].isArchived!==false)throw Error('unique active target item required');
      const item=await readItemValues(matches[0]);
      // Complete scoped inventory, NOT a claim about all items in Project.
      return {nodes:[item],totalCount:1,pageInfo:{hasNextPage:false}};
    },
    async readItems(expectedIds){
      if(!Array.isArray(expectedIds)||expectedIds.length>2000||expectedIds.some(x=>!validId(x))||new Set(expectedIds).size!==expectedIds.length)throw Error('invalid expected issue identities');
      const expected=new Set(expectedIds);
      const items=await projectConnection('items',10000);
      const matched=new Set();
      // Read fields only for the expected issues; unrelated project items
      // retain their identity and membership, not their metadata.
      for(const item of items.nodes){
        if(!expected.has(item.content?.id))continue;
        if(matched.has(item.content.id)||item.isArchived!==false||item.content.__typename!=='Issue')throw Error('ambiguous imported item');
        matched.add(item.content.id);
        Object.assign(item,await readItemValues(item));
      }
      if(matched.size!==expected.size)throw Error('missing imported issue');
      return items;
    }
  });
}
